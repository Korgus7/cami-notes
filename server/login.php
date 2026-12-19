<?php
require __DIR__ . '/core.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    json_response(['error' => 'Použi metódu POST'], 405);
}

$in = get_json_input();
$username = trim($in['username'] ?? '');
$password = $in['password'] ?? '';

$pdo = get_db();
$stmt = $pdo->prepare('SELECT id, password_hash, kdf_salt FROM users WHERE username = ?');
$stmt->execute([$username]);
$user = $stmt->fetch();

if (!$user || !password_verify($password, $user['password_hash'])) {
    json_response(['error' => 'Nesprávne meno alebo heslo'], 401);
}

json_response([
    'token' => create_jwt((int)$user['id'], $username),
    'kdf_salt' => $user['kdf_salt'],
]);
