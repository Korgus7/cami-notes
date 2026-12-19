<?php
require __DIR__ . '/core.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    json_response(['error' => 'Použi metódu POST'], 405);
}

$in = get_json_input();
$username = trim($in['username'] ?? '');
$password = $in['password'] ?? '';
$kdfSalt  = trim($in['kdf_salt'] ?? '');
$invite   = $in['invite_code'] ?? '';

if ($invite !== $config['invite_code']) {
    json_response(['error' => 'Nesprávny pozývací kód'], 403);
}
if (strlen($username) < 3 || strlen($password) < 8 || strlen($kdfSalt) < 16) {
    json_response(['error' => 'Neplatné údaje (meno min. 3 znaky, heslo min. 8 znakov)'], 400);
}

try {
    $pdo = get_db();
    $stmt = $pdo->prepare('INSERT INTO users (username, password_hash, kdf_salt) VALUES (?, ?, ?)');
    $stmt->execute([$username, password_hash($password, PASSWORD_DEFAULT), $kdfSalt]);
    $userId = (int)$pdo->lastInsertId();

    json_response([
        'token' => create_jwt($userId, $username),
        'kdf_salt' => $kdfSalt,
    ], 201);
} catch (PDOException $e) {
    if ($e->getCode() === '23000') {
        json_response(['error' => 'Toto meno už existuje'], 409);
    }
    json_response(['error' => 'Chyba databázy'], 500);
}
