<?php
require __DIR__ . '/core.php';

$userId = require_auth();
$pdo = get_db();

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $since = (int)($_GET['since'] ?? 0);
    $stmt = $pdo->prepare(
        'SELECT id, ciphertext, iv, updated_at, deleted
         FROM notes
         WHERE user_id = ? AND updated_at > ?
         ORDER BY updated_at ASC'
    );
    $stmt->execute([$userId, $since]);

    json_response([
        'notes' => $stmt->fetchAll(),
        'server_time' => (int)(microtime(true) * 1000),
    ]);
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $in = get_json_input();
    $notes = $in['notes'] ?? [];

    if (!is_array($notes)) {
        json_response(['error' => 'Očakáva sa pole notes'], 400);
    }

    $stmt = $pdo->prepare(
        'INSERT INTO notes (id, user_id, ciphertext, iv, updated_at, deleted)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
            ciphertext = IF(VALUES(updated_at) >= updated_at, VALUES(ciphertext), ciphertext),
            iv         = IF(VALUES(updated_at) >= updated_at, VALUES(iv), iv),
            deleted    = IF(VALUES(updated_at) >= updated_at, VALUES(deleted), deleted),
            updated_at = GREATEST(updated_at, VALUES(updated_at))'
    );

    $pdo->beginTransaction();
    try {
        foreach ($notes as $n) {
            if (empty($n['id']) || !isset($n['ciphertext'], $n['iv'], $n['updated_at'])) {
                continue;
            }
            $stmt->execute([
                (string)$n['id'],
                $userId,
                (string)$n['ciphertext'],
                (string)$n['iv'],
                (int)$n['updated_at'],
                !empty($n['deleted']) ? 1 : 0,
            ]);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        json_response(['error' => 'Chyba pri ukladaní poznámok'], 500);
    }

    json_response([
        'ok' => true,
        'server_time' => (int)(microtime(true) * 1000),
    ]);
}

json_response(['error' => 'Nepodporovaná metóda'], 405);
