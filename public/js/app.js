// Main application logic
const App = (() => {
  // DOM elements
  const $ = (sel) => document.querySelector(sel);

  const statusDot = $('#status-dot');
  const statusText = $('#status-text');
  const hintConnect = $('#hint-connect');
  const btnConnect = $('#btn-connect');
  const btnFlash = $('#btn-flash');
  const btnGenerate = $('#btn-generate');
  const btnToggleVis = $('#btn-toggle-visibility');
  const cfgPassEnable = $('#cfg-password-enable');
  const cfgMouseEnable = $('#cfg-mouse-enable');
  const cfgPassword = $('#cfg-password');
  const passwordSection = $('#password-section');
  const passwordStrength = $('#password-strength');
  const progressContainer = $('#progress-container');
  const progressFill = $('#progress-fill');
  const progressText = $('#progress-text');
  const logEl = $('#log');

  // State
  let serialSupported = false;
  let deviceInBootloader = false;
  let flashInProgress = false;

  // === Init ===

  function init() {
    // Check Web Serial API support
    if ('serial' in navigator) {
      serialSupported = true;
      btnConnect.disabled = false;
      btnFlash.disabled = false;
      setStatus('ready', 'Готов к подключению');
    } else {
      setStatus('error', 'Web Serial API не поддерживается');
      hintConnect.innerHTML = 'Необходим <strong>Google Chrome</strong> для работы с Web Serial API.';
    }

    // Event listeners
    btnConnect.addEventListener('click', handleConnect);
    btnFlash.addEventListener('click', handleFlash);
    btnGenerate.addEventListener('click', handleGeneratePassword);
    btnToggleVis.addEventListener('click', handleToggleVisibility);
    cfgPassEnable.addEventListener('change', handleConfigChange);
    cfgMouseEnable.addEventListener('change', () => log('Настройка изменена. Нажмите "Прошить" для применения.', 'info'));
    cfgPassword.addEventListener('input', updatePasswordStrength);

    // Listen for serial port connections/disconnections
    if (serialSupported) {
      navigator.serial.addEventListener('connect', (e) => {
        log('Устройство подключено: ' + (e.target?.getInfo?.()?.usbProductName || 'Pro Micro'), 'ok');
      });
      navigator.serial.addEventListener('disconnect', (e) => {
        log('Устройство отключено.', 'warn');
        setStatus('error', 'Устройство отключено');
      });
    }

    log('Password Move v1.0 готов к работе.', 'info');
    log('Поддерживается только <strong>Google Chrome</strong> (Web Serial API).', 'info');
    log('', 'info');
    log('<strong>⚠ Кнопка:</strong> припаяйте кнопку между пином <strong>2</strong> и <strong>GND</strong> на Pro Micro.', 'warn');
    log('Схема: GND ───[ кнопка ]─── Pin 2', 'hint');
    log('', 'info');
  }

  // === Status ===

  function setStatus(state, text) {
    statusDot.className = 'status-dot';
    if (state === 'connected') statusDot.classList.add('connected');
    if (state === 'bootloader') statusDot.classList.add('bootloader');
    statusText.textContent = text;
  }

  // === Logging ===

  function log(msg, type = 'info') {
    const entry = document.createElement('div');
    entry.className = 'log-entry log-' + type;
    if (type === 'hint') entry.className = 'log-entry';
    entry.innerHTML = msg || '&nbsp;';
    logEl.appendChild(entry);
    logEl.scrollTop = logEl.scrollHeight;
  }

  // === Handlers ===

  async function handleConnect() {
    if (!serialSupported) {
      log('Web Serial API не поддерживается. Используйте Chrome.', 'error');
      return;
    }

    try {
      const port = await navigator.serial.requestPort();
      log('Порт выбран. Определяем режим...', 'info');

      const info = port.getInfo();
      const usbInfo = info?.usbVendorId ? ' (USB ' +
        info.usbVendorId.toString(16) + ':' +
        info.usbProductId.toString(16) + ')' : '';
      log('Устройство: ' + (info?.usbProductName || 'неизвестно') + usbInfo, 'data');

      // Try connecting at 57600 (bootloader baud) to check if it's in bootloader mode
      try {
        await STK500.connect(port);
        await STK500.sync();
        deviceInBootloader = true;
        setStatus('bootloader', 'Bootloader активен');
        log('Устройство в режиме bootloader — готово к прошивке.', 'ok');
        await STK500.disconnect();
      } catch (e) {
        // Not in bootloader mode — might be running firmware
        try { await STK500.disconnect(); } catch(_) {}
        deviceInBootloader = false;
        setStatus('connected', 'Устройство подключено (обычный режим)');
        log('Устройство в обычном режиме.', 'info');
        log('Для прошивки нажмите <strong>дважды Reset</strong> на Pro Micro.', 'hint');
      }
    } catch (e) {
      if (e.name !== 'AbortError') {
        log('Ошибка: ' + e.message, 'error');
      }
    }
  }

  async function handleFlash() {
    if (flashInProgress) return;
    if (!serialSupported) {
      log('Web Serial API не поддерживается. Используйте Chrome.', 'error');
      return;
    }

    flashInProgress = true;
    btnFlash.disabled = true;
    btnFlash.textContent = 'ИДЁТ ПРОШИВКА...';
    progressContainer.style.display = 'flex';
    progressFill.style.width = '0%';
    progressText.textContent = '0%';

    try {
      // Step 1: Flash firmware
      await Flasher.flash(
        'firmware/password-move.hex',
        (pct) => {
          progressFill.style.width = pct + '%';
          progressText.textContent = pct + '%';
        },
        log
      );

      setStatus('connected', 'Прошивка завершена');

      // Step 2: Wait for device reboot
      log('', 'info');
      log('Ожидание перезагрузки устройства (3 сек)...', 'info');
      await new Promise(r => setTimeout(r, 3000));

      // Step 3: Send configuration via serial
      log('Отправка настроек на устройство...', 'info');
      const config = {
        passwordEnabled: cfgPassEnable.checked,
        password: cfgPassword.value,
        mouseEnabled: cfgMouseEnable.checked,
      };

      await SerialConfig.configure(config, log);

      log('', 'info');
      log('🎉 Всё готово! Устройство настроено и работает.', 'ok');
      if (config.passwordEnabled) {
        log('Короткое нажатие кнопки введёт пароль.', 'info');
      }
      if (config.mouseEnabled) {
        log('Длинное нажатие кнопки переключает режим мыши.', 'info');
      }

    } catch (e) {
      log('Ошибка: ' + e.message, 'error');
      log('Попробуйте: 1) Переподключить устройство 2) Перезагрузить страницу 3) Проверить bootloader', 'warn');
      setStatus('error', 'Ошибка прошивки');
    } finally {
      flashInProgress = false;
      btnFlash.disabled = false;
      btnFlash.textContent = 'Прошить устройство';
      progressContainer.style.display = 'none';
    }
  }

  function handleGeneratePassword() {
    const length = 16;
    const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const lower = 'abcdefghjkmnpqrstuvwxyz';
    const digits = '23456789';
    const symbols = '!@#$%^&*()-_=+[]{};:,.<>?';
    const all = upper + lower + digits + symbols;

    let pass = '';
    // Ensure at least one of each type
    pass += upper[Math.floor(Math.random() * upper.length)];
    pass += lower[Math.floor(Math.random() * lower.length)];
    pass += digits[Math.floor(Math.random() * digits.length)];
    pass += symbols[Math.floor(Math.random() * symbols.length)];

    // Fill rest
    for (let i = 4; i < length; i++) {
      pass += all[Math.floor(Math.random() * all.length)];
    }

    // Shuffle
    pass = pass.split('').sort(() => Math.random() - 0.5).join('');

    cfgPassword.value = pass;
    updatePasswordStrength();
    log('Сгенерирован пароль: ' + pass, 'data');
  }

  function handleToggleVisibility() {
    const isPassword = cfgPassword.type === 'password';
    cfgPassword.type = isPassword ? 'text' : 'password';
    document.getElementById('eye-icon').textContent = isPassword ? '🙈' : '👁';
  }

  function handleConfigChange() {
    const enabled = cfgPassEnable.checked;
    passwordSection.style.display = enabled ? 'block' : 'none';
    if (!enabled) {
      cfgPassword.value = '';
      passwordStrength.textContent = '';
    }
    log('Ввод пароля ' + (enabled ? 'включён' : 'выключен') +
        '. Нажмите "Прошить" для применения.', 'info');
  }

  function updatePasswordStrength() {
    const pass = cfgPassword.value;
    if (!pass) {
      passwordStrength.textContent = '';
      passwordStrength.style.color = '';
      return;
    }

    let score = 0;
    if (pass.length >= 8) score++;
    if (pass.length >= 12) score++;
    if (/[a-z]/.test(pass)) score++;
    if (/[A-Z]/.test(pass)) score++;
    if (/[0-9]/.test(pass)) score++;
    if (/[^a-zA-Z0-9]/.test(pass)) score++;

    let text, color;
    if (score <= 2) { text = 'Слабый пароль'; color = '#ff4444'; }
    else if (score <= 4) { text = 'Средний пароль'; color = '#ffaa00'; }
    else { text = 'Надёжный пароль'; color = '#00ff41'; }

    passwordStrength.textContent = text + ' (' + pass.length + ' симв.)';
    passwordStrength.style.color = color;
  }

  return { init, log };
})();

// Boot
document.addEventListener('DOMContentLoaded', () => App.init());
