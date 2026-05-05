// Send configuration to running firmware via serial
const SerialConfig = (() => {
  let port = null;
  let writer = null;
  let reader = null;

  async function connect() {
    port = await navigator.serial.requestPort();
    await port.open({ baudRate: 9600, dataBits: 8, stopBits: 1, parity: 'none' });
    writer = port.writable.getWriter();
    reader = port.readable.getReader();
    return true;
  }

  async function disconnect() {
    try { reader?.releaseLock(); } catch(e) {}
    try { writer?.releaseLock(); } catch(e) {}
    reader = null;
    writer = null;
    if (port) {
      try { await port.close(); } catch(e) {}
      port = null;
    }
  }

  async function sendCommand(cmd) {
    if (!writer) throw new Error('Not connected');
    await writer.write(new Uint8Array(cmd));
  }

  async function readAck(timeout = 3000) {
    // Read 2 bytes: "OK" or "E" (error)
    const buf = [];
    const start = Date.now();
    while ((Date.now() - start) < timeout) {
      try {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          for (const b of value) {
            buf.push(b);
            if (buf.length >= 2) break;
          }
          if (buf.length >= 2) break;
        }
      } catch (e) {
        if (e.message?.includes('timeout')) continue;
        throw e;
      }
    }

    if (buf.length < 2) throw new Error('No response from firmware');
    if (buf[0] === 0x4F && buf[1] === 0x4B) return true; // "OK"
    if (buf[0] === 0x45) throw new Error('Firmware error');
    throw new Error('Unknown response: ' + buf.map(b=>String.fromCharCode(b)).join(''));
  }

  async function readConfig(timeout = 3000) {
    await sendCommand([0x52]); // 'R'
    // Response: 'C' + flags + passLen + password
    const buf = [];
    const start = Date.now();

    while ((Date.now() - start) < timeout) {
      try {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          for (const b of value) buf.push(b);
          if (buf[0] === 0x43 && buf.length >= 3 + (buf[2] || 0)) {
            // Got 'C' + flags + len + enough data for password
            if (buf.length >= 3 + buf[2]) break;
          }
        }
      } catch (e) {
        if (e.message?.includes('timeout')) continue;
        throw e;
      }
    }

    if (buf.length < 3 || buf[0] !== 0x43) {
      throw new Error('Invalid config response');
    }

    const flags = buf[1];
    const passLen = buf[2];
    const password = String.fromCharCode(...buf.slice(3, 3 + passLen));

    return {
      passwordEnabled: !!(flags & 0x01),
      mouseEnabled: !!(flags & 0x02),
      password,
    };
  }

  // === High-level configuration API ===

  /**
   * Write full configuration to device
   * @param {object} config - {passwordEnabled, password, mouseEnabled}
   * @param {function} onLog - log callback(msg, type)
   */
  async function configure(config, onLog) {
    const log = (msg, type) => onLog?.(msg, type);

    log('Подключение к устройству для настройки...', 'info');
    log('Выберите устройство (Pro Micro должен быть в обычном режиме).', 'hint');

    try {
      await connect();
      log('Подключено на 9600 бод.', 'ok');
    } catch (e) {
      log('Ошибка подключения: ' + e.message, 'error');
      throw e;
    }

    // Wait a moment for device to be ready
    await new Promise(r => setTimeout(r, 300));

    // Set password
    if (config.passwordEnabled && config.password) {
      try {
        const passBytes = new TextEncoder().encode(config.password);
        const len = Math.min(passBytes.length, 32);
        const cmd = new Uint8Array(2 + len);
        cmd[0] = 0x50; // 'P'
        cmd[1] = len;
        cmd.set(passBytes.slice(0, len), 2);

        log('Отправка пароля (' + len + ' символов)...', 'info');
        await sendCommand(Array.from(cmd));
        await readAck();
        log('Пароль принят.', 'ok');
      } catch (e) {
        log('Ошибка отправки пароля: ' + e.message, 'error');
        throw e;
      }
    } else {
      // Clear password
      try {
        const cmd = new Uint8Array(2);
        cmd[0] = 0x50; // 'P'
        cmd[1] = 0;    // length = 0
        await sendCommand(Array.from(cmd));
        await readAck();
        log('Пароль очищен.', 'ok');
      } catch (e) {
        log('Ошибка очистки пароля: ' + e.message, 'error');
        throw e;
      }
    }

    // Set flags
    try {
      let flags = 0;
      if (config.passwordEnabled) flags |= 0x01;
      if (config.mouseEnabled) flags |= 0x02;

      log('Отправка флагов (0x' + flags.toString(16) + ')...', 'info');
      await sendCommand([0x46, flags]); // 'F' + flags
      await readAck();
      log('Флаги приняты.', 'ok');
    } catch (e) {
      log('Ошибка отправки флагов: ' + e.message, 'error');
      throw e;
    }

    // Save
    try {
      log('Сохранение в EEPROM...', 'info');
      await sendCommand([0x53]); // 'S'
      await readAck();
      log('Настройки сохранены в EEPROM.', 'ok');
    } catch (e) {
      log('Ошибка сохранения: ' + e.message, 'error');
      throw e;
    }

    // Reset device
    try {
      await sendCommand([0x58]); // 'X'
      log('Устройство перезагружается с новыми настройками.', 'ok');
    } catch (e) {
      // Reset may not respond — that's OK
    }

    await disconnect();
    log('Готово! Устройство настроено.', 'ok');

    return true;
  }

  return { connect, disconnect, configure, readConfig };
})();
