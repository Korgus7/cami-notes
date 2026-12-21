<?php
/**
 * Prílohy po kúskoch (max 4 MB na kúsok, zašifrované už v aplikácii).
 *
 *   POST blob.php?id=ID&idx=N&total=T     telo = bajty kúsku      → uloží kúsok
 *   GET  blob.php?id=ID&idx=N                                       → vráti bajty kúsku
 *   POST blob.php?action=delete           {"ids": ["ID", ...]}     → zmaže celé prílohy
 */
require __DIR__ . '/core.php';

const MAX_CHUNK_BYTES = 4 * 1024 * 1024 + 64; // 4 MB + IV a overovací tag
const MAX_CHUNKS = 64;

$userId = require_auth();
$pdo = get_db();
$pdo->setAttribute(PDO::ATTR_EMULATE_PREPARES, false);

function valid_blob_id(string $id): bool
{
    return (bool)preg_match('/^[A-Za-z0-9-]{8,64}$/', $id);
}

$method = $_SERVER['REQUEST_METHOD'];
$action = (string)($_GET['action'] ?? '');

if ($method === 'POST' && $action === 'delete') {
    $in = get_json_input();
    $ids = $in['ids'] ?? [];
    if (!is_array($ids)) {
        json_response(['error' => 'Očakáva sa pole ids'], 400);
    }
    $stmt = $pdo->prepare('DELETE FROM blob_chunks WHERE user_id = ? AND blob_id = ?');
    $deleted = 0;
    foreach ($ids as $id) {
        $id = (string)$id;
        if (!valid_blob_id($id)) {
            continue;
        }
        $stmt->execute([$userId, $id]);
        $deleted += $stmt->rowCount();
    }
    json_response(['ok' => true, 'deleted_chunks' => $deleted]);
}

$id = (string)($_GET['id'] ?? '');
$idx = filter_var($_GET['idx'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 0]]);
if (!valid_blob_id($id) || $idx === false || $idx === null) {
    json_response(['error' => 'Neplatné id alebo poradie kúsku'], 400);
}

if ($method === 'POST') {
    $total = filter_var($_GET['total'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    if ($total === false || $total === null || $total > MAX_CHUNKS || $idx >= $total) {
        json_response(['error' => 'Neplatný počet kúskov'], 400);
    }

    $data = file_get_contents('php://input');
    if ($data === false || $data === '') {
        json_response(['error' => 'Kúsok prílohy je prázdny (skontroluj post_max_size)'], 400);
    }
    if (strlen($data) > MAX_CHUNK_BYTES) {
        json_response(['error' => 'Kúsok prílohy je príliš veľký'], 413);
    }

    try {
        $stmt = $pdo->prepare(
            'INSERT INTO blob_chunks (user_id, blob_id, idx, total, data)
             VALUES (?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE total = VALUES(total), data = VALUES(data)'
        );
        $stmt->bindValue(1, $userId, PDO::PARAM_INT);
        $stmt->bindValue(2, $id);
        $stmt->bindValue(3, $idx, PDO::PARAM_INT);
        $stmt->bindValue(4, $total, PDO::PARAM_INT);
        $stmt->bindValue(5, $data, PDO::PARAM_LOB);
        $stmt->execute();
    } catch (Throwable $e) {
        json_response(['error' => 'Chyba pri ukladaní prílohy'], 500);
    }

    json_response(['ok' => true]);
}

if ($method === 'GET') {
    $stmt = $pdo->prepare('SELECT data FROM blob_chunks WHERE user_id = ? AND blob_id = ? AND idx = ?');
    $stmt->execute([$userId, $id, $idx]);
    $row = $stmt->fetch();
    if (!$row) {
        json_response(['error' => 'Kúsok prílohy na serveri nie je'], 404);
    }
    $data = $row['data'];
    if (is_resource($data)) {
        $data = stream_get_contents($data);
    }
    header('Content-Type: application/octet-stream');
    header('Content-Length: ' . strlen((string)$data));
    header('Cache-Control: private, no-store');
    echo $data;
    exit;
}

json_response(['error' => 'Nepodporovaná metóda'], 405);
