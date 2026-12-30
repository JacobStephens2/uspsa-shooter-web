<?php
// Leaderboard for Practical Range.
//
//   GET   the best matches
//   POST  {"name": "ABC", "stages": [{alpha, charlie, delta, misses, noShoots, penalties, time}, ...]}
//
// The game runs in the player's browser, so its numbers can't be trusted. The hit factor is worked out
// here, and results that the two courses of fire can't produce are refused.

declare(strict_types=1);
ini_set('display_errors', '0');

const COURSES = [
    ['papers' => 5, 'steels' => 3, 'threat' => false],
    ['papers' => 3, 'steels' => 1, 'threat' => true],
];
const FIRE_INTERVAL = 0.11; // seconds between shots, as in Weapon.js
const LONGEST_STAGE = 3600;
const SHOWN = 10;
const POSTS_PER_HOUR = 20;
const REFUSED_INITIALS = ['ASS', 'CUM', 'CUN', 'DIK', 'FAG', 'FUC', 'FUK', 'FUQ', 'JAP', 'KKK', 'KYS', 'NGR', 'NIG', 'SEX', 'TIT'];

function reply(int $status, array $body): never
{
    http_response_code($status);
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    echo json_encode($body);
    exit;
}

function db(): PDO
{
    $db = new PDO('sqlite:' . (getenv('RANGE_SCORES_DB') ?: '/var/lib/practical-range/scores.sqlite'));
    $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $db->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    $db->exec('PRAGMA busy_timeout = 3000');
    $db->exec('CREATE TABLE IF NOT EXISTS scores (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, hit_factor REAL NOT NULL, seconds REAL NOT NULL,
        stages TEXT NOT NULL, posted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
    $db->exec('CREATE INDEX IF NOT EXISTS by_hit_factor ON scores (hit_factor DESC, id)');
    $db->exec('CREATE TABLE IF NOT EXISTS recent_posts (sender TEXT NOT NULL, at INTEGER NOT NULL)');
    $db->exec('CREATE TABLE IF NOT EXISTS secret (value TEXT NOT NULL)');
    return $db;
}

function board(PDO $db): array
{
    $rows = $db->query('SELECT id, name, hit_factor AS hitFactor, seconds AS time FROM scores
        ORDER BY hit_factor DESC, id LIMIT ' . SHOWN)->fetchAll();
    return ['scores' => $rows, 'total' => (int) $db->query('SELECT COUNT(*) FROM scores')->fetchColumn()];
}

/** The stage's hit factor, or null when the course can't produce these numbers. */
function hitFactor(mixed $stage, array $course): ?float
{
    if (!is_array($stage)) return null;
    foreach (['alpha', 'charlie', 'delta', 'misses', 'noShoots', 'penalties'] as $key) {
        if (!is_int($stage[$key] ?? null) || $stage[$key] < 0 || $stage[$key] > 1000) return null;
    }
    $time = $stage['time'] ?? null;
    if (!is_int($time) && !is_float($time)) return null;

    $hits = $stage['alpha'] + $stage['charlie'] + $stage['delta'];
    $steelsStanding = $stage['misses'] - (2 * $course['papers'] - $hits);
    if ($hits > 2 * $course['papers'] || $steelsStanding < 0 || $steelsStanding > $course['steels']) return null;
    if ($stage['penalties'] !== 0 && !($course['threat'] && $stage['penalties'] === 5)) return null;

    $shots = $hits + $course['steels'] - $steelsStanding + $stage['noShoots'];
    if ($time < 0.01 || $time > LONGEST_STAGE || $time < ($shots - 1) * FIRE_INTERVAL - 0.05) return null;

    $points = 5 * $stage['alpha'] + 3 * $stage['charlie'] + $stage['delta']
        - 10 * ($stage['misses'] + $stage['noShoots'] + $stage['penalties']);
    return max(0, $points) / $time;
}

/** Count this sender's posts without keeping their address: it is hashed, and dropped after an hour. */
function tooManyPosts(PDO $db): bool
{
    $secret = $db->query('SELECT value FROM secret')->fetchColumn();
    if ($secret === false) {
        $secret = bin2hex(random_bytes(32));
        $db->prepare('INSERT INTO secret VALUES (?)')->execute([$secret]);
    }
    $sender = hash_hmac('sha256', $_SERVER['REMOTE_ADDR'] ?? '', $secret);
    $db->prepare('DELETE FROM recent_posts WHERE at < ?')->execute([time() - 3600]);
    $count = $db->prepare('SELECT COUNT(*) FROM recent_posts WHERE sender = ?');
    $count->execute([$sender]);
    if ($count->fetchColumn() >= POSTS_PER_HOUR) return true;
    $db->prepare('INSERT INTO recent_posts VALUES (?, ?)')->execute([$sender, time()]);
    return false;
}

function post(PDO $db): array
{
    // Requiring JSON also stops other sites from posting through a visitor's browser.
    if (!str_starts_with($_SERVER['CONTENT_TYPE'] ?? '', 'application/json')) reply(415, ['error' => 'Send JSON.']);
    $match = json_decode((string) file_get_contents('php://input', length: 4096), true);
    $name = $match['name'] ?? null;
    $stages = $match['stages'] ?? null;

    if (!is_string($name) || !preg_match('/^[A-Z]{3}$/D', $name)) reply(400, ['error' => 'Enter three letters.']);
    if (in_array($name, REFUSED_INITIALS, true)) reply(400, ['error' => 'Please choose other initials.']);
    if (!is_array($stages) || !array_is_list($stages) || count($stages) !== count(COURSES)) {
        reply(400, ['error' => 'Finish both stages to post a score.']);
    }
    $factors = array_map('hitFactor', $stages, COURSES);
    if (in_array(null, $factors, true) || array_sum($factors) <= 0) reply(400, ['error' => 'That score can’t be posted.']);
    $average = array_sum($factors) / count($factors);

    $db->exec('BEGIN IMMEDIATE');
    if (tooManyPosts($db)) {
        $db->exec('COMMIT');
        reply(429, ['error' => 'Too many scores posted. Try again in an hour.']);
    }
    $db->prepare('INSERT INTO scores (name, hit_factor, seconds, stages) VALUES (?, ?, ?, ?)')
        ->execute([$name, $average, array_sum(array_column($stages, 'time')), json_encode($stages)]);
    $id = (int) $db->lastInsertId();
    $better = $db->prepare('SELECT COUNT(*) FROM scores WHERE hit_factor >= ? AND id != ?');
    $better->execute([$average, $id]);
    $rank = 1 + (int) $better->fetchColumn();
    $db->exec('COMMIT');
    return ['id' => $id, 'rank' => $rank] + board($db);
}

try {
    match ($_SERVER['REQUEST_METHOD']) {
        'GET' => reply(200, board(db())),
        'POST' => reply(200, post(db())),
        default => reply(405, ['error' => 'Use GET or POST.']),
    };
} catch (Throwable $e) {
    error_log('Practical Range leaderboard: ' . $e->getMessage());
    reply(500, ['error' => 'The leaderboard is unavailable right now.']);
}
