const { app, BrowserWindow, ipcMain, session } = require('electron');
const path = require('path');
const Store = require('electron-store');
const crypto = require('crypto');
const fs = require('fs');

// Включаем поддержку Speech API
app.commandLine.appendSwitch('enable-speech-dispatcher');

const store = new Store();
let mainWindow;
let authWindow;

const logFilePath = path.join(app.getPath('userData'), 'diamond-log.txt');

function logToFile(message) {
  const timestamp = new Date().toISOString();
  const logMessage = `[${timestamp}] ${message}\n`;
  try {
    fs.appendFileSync(logFilePath, logMessage, { flag: 'a' });
  } catch (e) {
    console.error('Ошибка записи лога:', e);
  }
}

// Разрешаем доступ к микрофону для Web Speech API
app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (permission === 'media') {
      callback(true);
    } else {
      callback(false);
    }
  });
});

const createWindow = () => {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    frame: false,
    transparent: true,
    backgroundColor: '#1e1e1e',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    },
    icon: path.join(__dirname, 'assets/icon.png'),
    show: false
  });

  // Локальный сервер для корректной работы Web Speech API
  const server = require('http').createServer((req, res) => {
    const filePath = path.join(__dirname, 'renderer', req.url === '/' ? 'index.html' : req.url);
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath);
      const mime = {
        '.html': 'text/html',
        '.css': 'text/css',
        '.js': 'application/javascript',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.ico': 'image/x-icon'
      };
      res.writeHead(200, { 'Content-Type': mime[ext] || 'text/plain' });
      res.end(data);
    });
  });
  server.listen(3000, () => {
    logToFile('Локальный сервер запущен на http://localhost:3000');
    mainWindow.loadURL('http://localhost:3000');
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    logToFile('Главное окно показано');
  });

  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools();
  }

  ipcMain.on('window-minimize', () => mainWindow.minimize());
  ipcMain.on('window-maximize', () => {
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.on('window-close', () => {
    server.close();
    mainWindow.close();
  });

  ipcMain.on('log-to-file', (event, message) => {
    logToFile(message);
  });

  ipcMain.handle('open-auth-window', async () => {
    logToFile('Запрос на открытие окна авторизации');
    return new Promise((resolve, reject) => {
      const codeVerifier = crypto.randomBytes(32).toString('base64url');
      const codeChallenge = crypto.createHash('sha256')
        .update(codeVerifier)
        .digest('base64url');

      const authUrl = `https://openrouter.ai/auth?callback_url=http://localhost:3000&code_challenge=${codeChallenge}&code_challenge_method=S256`;

      authWindow = new BrowserWindow({
        width: 500,
        height: 700,
        parent: mainWindow,
        modal: true,
        show: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true
        }
      });

      authWindow.loadURL(authUrl);
      authWindow.show();

      const handleRedirect = (event, url) => {
        logToFile(`Редирект на: ${url}`);
        if (url.startsWith('http://localhost:3000')) {
          event.preventDefault();
          const urlObj = new URL(url);
          const code = urlObj.searchParams.get('code');
          if (code) {
            logToFile(`Код получен: ${code.substring(0,10)}...`);
            exchangeCodeForKey(code, codeVerifier).then(apiKey => {
              logToFile(`Ключ получен, длина ${apiKey.length}`);
              resolve(apiKey);
              if (authWindow && !authWindow.isDestroyed()) authWindow.close();
            }).catch(error => {
              logToFile(`Ошибка обмена: ${error.message}`);
              reject(error);
              authWindow.close();
            });
          }
        }
      };

      authWindow.webContents.on('will-redirect', handleRedirect);
      authWindow.webContents.on('will-navigate', handleRedirect);
      authWindow.webContents.on('did-navigate', handleRedirect);
      authWindow.webContents.on('did-navigate-in-page', handleRedirect);

      authWindow.on('closed', () => {
        logToFile('Окно авторизации закрыто');
        reject(new Error('Auth window was closed'));
      });
    });
  });

  async function exchangeCodeForKey(code, codeVerifier) {
    logToFile('Обмен кода на ключ...');
    const response = await fetch('https://openrouter.ai/api/v1/auth/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: code,
        code_verifier: codeVerifier,
        code_challenge_method: 'S256'
      })
    });
    if (!response.ok) {
      const text = await response.text();
      logToFile(`Ошибка обмена: ${response.status} ${text}`);
      throw new Error(`Failed to exchange code for key: ${response.status}`);
    }
    const data = await response.json();
    logToFile(`Ответ от OpenRouter: ${JSON.stringify(data)}`);
    const apiKey = data.api_key || data.key || data.access_token;
    if (!apiKey) throw new Error('No API key in response');
    return apiKey;
  }

  ipcMain.on('save-user-api-key', (event, apiKey) => {
    store.set('userApiKey', apiKey);
    logToFile('Ключ сохранён');
  });

  ipcMain.handle('get-user-api-key', () => {
    const key = store.get('userApiKey');
    logToFile(`Ключ из хранилища: ${key ? 'найден' : 'не найден'}`);
    return key;
  });

  ipcMain.on('clear-user-api-key', () => {
    store.delete('userApiKey');
    logToFile('Ключ удалён');
  });
};

app.whenReady().then(() => {
  logToFile('Приложение запущено');
  createWindow();
});

app.on('window-all-closed', () => {
  logToFile('Все окна закрыты');
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});