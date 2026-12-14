import fs from 'node:fs';
import path from 'node:path';

/**
 * Patches the freshly generated Tauri Android project (`app/src-tauri/gen/android`)
 * with:
 * 1. RECORD_AUDIO / MODIFY_AUDIO_SETTINGS permissions
 * 2. Share Target intent filters (image/* single & multiple, text/plain)
 * 3. Home Screen Quick-Action Widget (AppWidgetProvider + resources + receiver)
 * 4. Custom MainActivity.kt that queues shared photos/text & widget actions into filesDir
 */

const appDir = path.resolve(process.cwd());
const extrasDir = path.join(appDir, 'android-extras');
const androidMainDir = path.join(appDir, 'src-tauri', 'gen', 'android', 'app', 'src', 'main');
const manifestPath = path.join(androidMainDir, 'AndroidManifest.xml');

if (!fs.existsSync(manifestPath)) {
  console.error(`AndroidManifest.xml not found at: ${manifestPath}`);
  process.exit(1);
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

// 1. Copy Kotlin sources & Android resources into generated project
const extrasJava = path.join(extrasDir, 'java');
const extrasRes = path.join(extrasDir, 'res');
if (fs.existsSync(extrasJava)) {
  copyDirRecursive(extrasJava, path.join(androidMainDir, 'java'));
}
if (fs.existsSync(extrasRes)) {
  copyDirRecursive(extrasRes, path.join(androidMainDir, 'res'));
}

// 2. Patch AndroidManifest.xml idempotently
let manifest = fs.readFileSync(manifestPath, 'utf8');

// 2a. Audio recording permissions
if (!manifest.includes('android.permission.RECORD_AUDIO')) {
  manifest = manifest.replace(
    /<uses-permission\s+android:name="android\.permission\.INTERNET"\s*\/>/,
    `<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.RECORD_AUDIO" />\n    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />`
  );
}

// 2b. Share Target intent filters inside MainActivity
if (!manifest.includes('android.intent.action.SEND')) {
  const shareFilters = `
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="image/*" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND_MULTIPLE" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="image/*" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>
        </activity>`;

  if (!manifest.includes('</activity>')) {
    console.error('Could not locate </activity> in AndroidManifest.xml');
    process.exit(1);
  }
  manifest = manifest.replace('</activity>', shareFilters);
}

// 2c. Ensure launchMode="singleTask" on MainActivity so onNewIntent handles shares/widget cleanly
if (!manifest.includes('android:launchMode=')) {
  manifest = manifest.replace(
    /<activity\b/,
    '<activity\n            android:launchMode="singleTask"'
  );
}

// 2d. Home Screen Widget receiver inside <application>
if (!manifest.includes('CamiNotesWidgetProvider')) {
  const widgetReceiver = `
        <receiver
            android:name=".CamiNotesWidgetProvider"
            android:exported="true"
            android:label="CamiNotes">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data
                android:name="android.appwidget.provider"
                android:resource="@xml/widget_caminotes_info" />
        </receiver>
    </application>`;

  if (!manifest.includes('</application>')) {
    console.error('Could not locate </application> in AndroidManifest.xml');
    process.exit(1);
  }
  manifest = manifest.replace('</application>', widgetReceiver);
}

fs.writeFileSync(manifestPath, manifest, 'utf8');
console.log('Patched Android project with Share Target, Quick Widget, and audio permissions.');
