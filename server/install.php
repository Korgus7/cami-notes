<?php
/**
 * CamiNotes – inštalácia synchronizačného servera
 *
 * 1. Nahraj obsah priečinka server/ na svoj hosting (napr. do poddomény notes.tvojadomena.sk).
 * 2. Vo Webadmine / cPanel vytvor prázdnu MySQL / MariaDB databázu a používateľa.
 * 3. Otvor v prehliadači https://notes.tvojadomena.sk/install.php a vyplň formulár.
 *
 * Inštalácia vytvorí tabuľky a súbor config.php. Keď config.php existuje,
 * tento súbor sa už nedá spustiť znova (ochrana pred prepísaním).
 */

declare(strict_types=1);

const CONFIG_FILE = __DIR__ . '/config.php';

$schema = [
    "CREATE TABLE IF NOT EXISTS users (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        username VARCHAR(64) NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        kdf_salt VARCHAR(255) NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uq_users_username (username)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

    "CREATE TABLE IF NOT EXISTS notes (
        id VARCHAR(64) NOT NULL,
        user_id INT UNSIGNED NOT NULL,
        ciphertext LONGTEXT NOT NULL,
        iv VARCHAR(64) NOT NULL,
        updated_at BIGINT NOT NULL,
        deleted TINYINT(1) NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, id),
        KEY idx_notes_user_updated (user_id, updated_at),
        CONSTRAINT fk_notes_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

    "CREATE TABLE IF NOT EXISTS blob_chunks (
        user_id INT UNSIGNED NOT NULL,
        blob_id VARCHAR(64) NOT NULL,
        idx SMALLINT UNSIGNED NOT NULL,
        total SMALLINT UNSIGNED NOT NULL,
        data LONGBLOB NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, blob_id, idx),
        CONSTRAINT fk_blob_chunks_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
];

function h(string $s): string
{
    return htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
}

$installed = is_file(CONFIG_FILE);
$errors = [];
$done = false;

$form = [
    'db_host' => 'localhost',
    'db_port' => '3306',
    'db_name' => '',
    'db_user' => '',
    'invite_code' => '',
];

if (!$installed && $_SERVER['REQUEST_METHOD'] === 'POST') {
    foreach (array_keys($form) as $key) {
        $form[$key] = trim((string)($_POST[$key] ?? ''));
    }
    $dbPass = (string)($_POST['db_pass'] ?? '');

    if ($form['db_host'] === '' || $form['db_name'] === '' || $form['db_user'] === '') {
        $errors[] = 'Vyplň server, názov databázy a používateľa databázy.';
    }
    if (!ctype_digit($form['db_port'])) {
        $errors[] = 'Port musí byť číslo (zvyčajne 3306).';
    }
    if (strlen($form['invite_code']) < 6) {
        $errors[] = 'Pozývací kód musí mať aspoň 6 znakov.';
    }
    if (version_compare(PHP_VERSION, '8.1.0', '<')) {
        $errors[] = 'Server potrebuje PHP 8.1 alebo novšie (teraz beží ' . PHP_VERSION . ').';
    }
    if (!extension_loaded('pdo_mysql')) {
        $errors[] = 'Na serveri chýba rozšírenie PHP pdo_mysql.';
    }
    if (!is_writable(__DIR__)) {
        $errors[] = 'Do priečinka servera sa nedá zapisovať – nastav práva zápisu, aby sa mohol vytvoriť config.php.';
    }

    if (!$errors) {
        try {
            $dsn = "mysql:host={$form['db_host']};port={$form['db_port']};dbname={$form['db_name']};charset=utf8mb4";
            $pdo = new PDO($dsn, $form['db_user'], $dbPass, [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            ]);
            foreach ($schema as $sql) {
                $pdo->exec($sql);
            }
        } catch (PDOException $e) {
            $errors[] = 'Pripojenie k databáze zlyhalo: ' . $e->getMessage();
        }
    }

    if (!$errors) {
        $config = [
            'db_host' => $form['db_host'],
            'db_port' => (int)$form['db_port'],
            'db_name' => $form['db_name'],
            'db_user' => $form['db_user'],
            'db_pass' => $dbPass,
            'jwt_secret' => bin2hex(random_bytes(32)),
            'invite_code' => $form['invite_code'],
        ];

        $php = "<?php\n"
            . "// Vytvorené inštaláciou CamiNotes " . date('Y-m-d H:i') . "\n"
            . "if (basename(\$_SERVER['PHP_SELF']) === basename(__FILE__)) {\n"
            . "    http_response_code(403);\n"
            . "    exit('Forbidden');\n"
            . "}\n\n"
            . 'return ' . var_export($config, true) . ";\n";

        if (file_put_contents(CONFIG_FILE, $php, LOCK_EX) === false) {
            $errors[] = 'Súbor config.php sa nepodarilo zapísať.';
        } else {
            @chmod(CONFIG_FILE, 0640);
            $done = true;
        }
    }
}

$scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
$serverUrl = $scheme . '://' . ($_SERVER['HTTP_HOST'] ?? 'localhost')
    . rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '/')), '/');

header('Content-Type: text/html; charset=utf-8');
header('X-Robots-Tag: noindex');
?>
<!doctype html>
<html lang="sk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>CamiNotes – inštalácia servera</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 32px 16px;
    font: 15px/1.5 'Segoe UI', system-ui, sans-serif;
    background: #1c1f24; color: #e4e6ea;
  }
  .card {
    max-width: 460px; margin: 0 auto; padding: 24px;
    background: #262a31; border: 1px solid #3a404b; border-radius: 3px;
  }
  h1 { margin: 0 0 18px; font-size: 20px; font-weight: 600; }
  label { display: block; margin: 12px 0 4px; font-size: 13px; color: #b8bec9; }
  input {
    width: 100%; padding: 9px 10px; font: inherit; color: #e4e6ea;
    background: #1c1f24; border: 1px solid #3a404b; border-radius: 3px;
  }
  input:focus { outline: none; border-color: #5a7396; }
  .row { display: flex; gap: 10px; }
  .row > div:first-child { flex: 1; }
  .row > div:last-child { width: 90px; }
  button {
    margin-top: 20px; width: 100%; padding: 10px; font: inherit; font-weight: 600;
    color: #fff; background: #2d4362; border: 1px solid #3d5679; border-radius: 3px; cursor: pointer;
  }
  button:hover { background: #36507a; }
  .msg { padding: 10px 12px; margin-bottom: 14px; border-radius: 3px; }
  .err { background: #4a2326; border: 1px solid #7a3a3f; }
  .ok  { background: #213a2b; border: 1px solid #3c6b4e; }
  code {
    display: block; margin-top: 8px; padding: 8px 10px; font: 14px Consolas, monospace;
    background: #1c1f24; border: 1px solid #3a404b; border-radius: 3px; word-break: break-all;
  }
</style>
</head>
<body>
<div class="card">
  <h1>CamiNotes – inštalácia servera</h1>

<?php if ($done): ?>
  <div class="msg ok">
    Hotovo. Tabuľky sú vytvorené a config.php je uložený.<br><br>
    V aplikácii v okne Účet klikni na „Server:“ a zadaj túto adresu:
    <code><?= h($serverUrl) ?></code>
    <br>Pri registrácii zadaj pozývací kód, ktorý si si zvolil.<br><br>
    Odporúčanie: súbor <b>install.php</b> teraz zo servera zmaž.
  </div>

<?php elseif ($installed): ?>
  <div class="msg ok">
    Server je už nainštalovaný (config.php existuje). Inštaláciu nie je možné spustiť znova.<br><br>
    Súbor <b>install.php</b> môžeš zo servera zmazať.
  </div>

<?php else: ?>
  <?php foreach ($errors as $err): ?>
    <div class="msg err"><?= h($err) ?></div>
  <?php endforeach; ?>

  <form method="post" autocomplete="off">
    <div class="row">
      <div>
        <label for="db_host">Server databázy</label>
        <input id="db_host" name="db_host" value="<?= h($form['db_host']) ?>" required>
      </div>
      <div>
        <label for="db_port">Port</label>
        <input id="db_port" name="db_port" value="<?= h($form['db_port']) ?>" required>
      </div>
    </div>

    <label for="db_name">Názov databázy</label>
    <input id="db_name" name="db_name" value="<?= h($form['db_name']) ?>" required>

    <label for="db_user">Používateľ databázy</label>
    <input id="db_user" name="db_user" value="<?= h($form['db_user']) ?>" required>

    <label for="db_pass">Heslo databázy</label>
    <input id="db_pass" name="db_pass" type="password">

    <label for="invite_code">Pozývací kód (bez neho sa nikto nezaregistruje)</label>
    <input id="invite_code" name="invite_code" value="<?= h($form['invite_code']) ?>" required minlength="6">

    <button type="submit">Nainštalovať</button>
  </form>
<?php endif; ?>
</div>
</body>
</html>
