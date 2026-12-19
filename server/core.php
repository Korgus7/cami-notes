<?php
header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Content-Type, Authorization');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

if (!is_file(__DIR__ . '/config.php')) {
    http_response_code(503);
    echo json_encode(['error' => 'Server ešte nie je nainštalovaný – otvor install.php'], JSON_UNESCAPED_UNICODE);
    exit;
}

$config = require __DIR__ . '/config.php';

function get_db(): PDO {
    global $config;
    static $pdo = null;
    if ($pdo === null) {
        $dsn = "mysql:host={$config['db_host']};port={$config['db_port']};dbname={$config['db_name']};charset=utf8mb4";
        $pdo = new PDO($dsn, $config['db_user'], $config['db_pass'], [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
    }
    return $pdo;
}

function json_response(array $data, int $code = 200): never {
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function get_json_input(): array {
    $data = json_decode(file_get_contents('php://input'), true);
    return is_array($data) ? $data : [];
}

function b64url_encode(string $data): string {
    return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}

function b64url_decode(string $data): string {
    return base64_decode(strtr($data, '-_', '+/'));
}

function create_jwt(int $userId, string $username): string {
    global $config;
    $header = b64url_encode(json_encode(['alg' => 'HS256', 'typ' => 'JWT']));
    $payload = b64url_encode(json_encode([
        'sub' => $userId,
        'usr' => $username,
        'exp' => time() + (60 * 60 * 24 * 30), // platnosť 30 dní
    ]));
    $sig = b64url_encode(hash_hmac('sha256', "$header.$payload", $config['jwt_secret'], true));
    return "$header.$payload.$sig";
}

function require_auth(): int {
    global $config;
    $auth = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
    if (!preg_match('/^Bearer\s+(\S+)$/i', $auth, $m)) {
        json_response(['error' => 'Chýba prihlasovací token'], 401);
    }

    $parts = explode('.', $m[1]);
    if (count($parts) !== 3) {
        json_response(['error' => 'Neplatný token'], 401);
    }

    [$header, $payload, $sig] = $parts;
    $expected = b64url_encode(hash_hmac('sha256', "$header.$payload", $config['jwt_secret'], true));
    if (!hash_equals($expected, $sig)) {
        json_response(['error' => 'Neplatný podpis tokenu'], 401);
    }

    $data = json_decode(b64url_decode($payload), true);
    if (!$data || ($data['exp'] ?? 0) < time()) {
        json_response(['error' => 'Token vypršal, prihlás sa znova'], 401);
    }

    return (int)$data['sub'];
}
