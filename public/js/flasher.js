// Arduino Pro Micro flasher using STK500 protocol via Web Serial API
const Flasher = (() => {

  // === Public API ===

  async function flash(hexFileUrl, onProgress, onLog) {
    const log = (msg, type = 'info') => onLog?.(msg, type);

    // 1. Request serial port (bootloader)
    log('Выберите устройство в режиме bootloader...', 'info');
    log('Устройство должно быть в режиме bootloader (дважды нажмите Reset).', 'hint');

    let port;
    try {
      port = await navigator.serial.requestPort();
    } catch (e) {
      if (e.name === 'AbortError') {
        log('Выбор порта отменён.', 'warn');
        return false;
      }
      throw e;
    }

    // 2. Connect
    try {
      log('Подключение к bootloader...', 'info');
      await STK500.connect(port);
      log('Порт открыт на 57600 бод.', 'ok');
    } catch (e) {
      log('Ошибка подключения. Убедитесь, что устройство в режиме bootloader.', 'error');
      throw e;
    }

    // 3. Sync
    try {
      log('Синхронизация...', 'info');
      await STK500.sync();
      log('Синхронизация успешна.', 'ok');
    } catch (e) {
      log('Ошибка синхронизации. Попробуйте переподключить устройство.', 'error');
      throw e;
    }

    // 4. Set device
    try {
      log('Настройка параметров устройства...', 'info');
      await STK500.setDevice();
      await STK500.setDeviceExt();
      log('Параметры установлены.', 'ok');
    } catch (e) {
      log('Ошибка настройки параметров.', 'error');
      throw e;
    }

    // 5. Enter programming mode
    try {
      log('Вход в режим программирования...', 'info');
      await STK500.enterProgMode();
      log('Режим программирования активен.', 'ok');
    } catch (e) {
      log('Ошибка входа в режим программирования.', 'error');
      throw e;
    }

    // 6. Read signature (verify device)
    try {
      const sig = await STK500.readSignature();
      const sigStr = Array.from(sig).map(b => '0x' + b.toString(16).padStart(2,'0').toUpperCase()).join(' ');
      log('Сигнатура устройства: ' + sigStr, 'data');
      if (sig[0] === 0x1E && sig[1] === 0x95 && sig[2] === 0x87) {
        log('ATmega32U4 подтверждён.', 'ok');
      } else {
        log('Внимание: сигнатура не совпадает с ATmega32U4! Продолжаем...', 'warn');
      }
    } catch (e) {
      log('Не удалось прочитать сигнатуру: ' + e.message, 'warn');
    }

    // 7. Load and parse hex file
    log('Загрузка прошивки...', 'info');
    let hexRecords;
    try {
      const response = await fetch(hexFileUrl);
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const hexText = await response.text();
      hexRecords = parseIntelHex(hexText);
      log('Прошивка загружена (' + hexRecords.length + ' записей).', 'ok');
    } catch (e) {
      log('Ошибка загрузки прошивки: ' + e.message, 'error');
      throw e;
    }

    // 8. Program flash
    log('Программирование flash-памяти...', 'info');
    const pageCount = await programFlashWithProgress(hexRecords, onProgress, log);

    // 9. Leave programming mode
    try {
      log('Завершение программирования...', 'info');
      await STK500.leaveProgMode();
      log('Устройство перезагружается.', 'ok');
    } catch (e) {
      // Leave prog mode may fail if device already reset — this is OK
      log('Устройство перезагружено.', 'ok');
    }

    // 10. Disconnect
    await STK500.disconnect();

    log('', 'info');
    log('Прошивка завершена! (' + pageCount + ' страниц записано)', 'ok');
    log('Устройство перезагрузилось с новой прошивкой.', 'info');
    log('Теперь можно настроить параметры через панель "Настройки".', 'info');

    return true;
  }

  // === Helpers ===

  async function programFlashWithProgress(hexRecords, onProgress, log) {
    // Build pages from hex records
    const pages = STK500.buildPages(hexRecords);
    const totalPages = pages.length;

    for (let i = 0; i < totalPages; i++) {
      const page = pages[i];
      await STK500.loadAddress(page.address);
      await STK500.progPage(page.data, page.data.length);

      const pct = Math.floor(((i + 1) / totalPages) * 100);
      onProgress?.(pct);

      // Log every 10%
      if (pct % 10 === 0 || i === totalPages - 1) {
        log('  Страница ' + (i + 1) + '/' + totalPages + ' (' + pct + '%)', 'data');
      }
    }

    return totalPages;
  }

  function parseIntelHex(text) {
    const records = [];
    const lines = text.split(/\r?\n/);

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed[0] !== ':') continue;

      const bytes = [];
      for (let i = 1; i < trimmed.length; i += 2) {
        bytes.push(parseInt(trimmed.substr(i, 2), 16));
      }

      // Verify checksum
      let sum = 0;
      for (const b of bytes) sum = (sum + b) & 0xFF;
      if (sum !== 0) {
        console.warn('Checksum mismatch on line:', trimmed);
        continue;
      }

      const len = bytes[0];
      const addr = (bytes[1] << 8) | bytes[2];
      const type = bytes[3];

      if (type === 0x00) {
        // Data record
        const data = bytes.slice(4, 4 + len);
        records.push({ address: addr, data: new Uint8Array(data) });
      } else if (type === 0x01) {
        // End of file
        break;
      } else if (type === 0x04) {
        // Extended linear address — not needed for ATmega32U4 flash
      } else if (type === 0x05) {
        // Start linear address — ignore
      }
    }

    return records;
  }

  // Expose so STK500 can access
  STK500.buildPages = (hexRecords) => {
    const PAGE_SIZE = STK500.PAGE_SIZE;

    // Merge all hex records into a flat memory map
    const memory = new Map();
    for (const record of hexRecords) {
      for (let i = 0; i < record.data.length; i++) {
        memory.set(record.address + i, record.data[i]);
      }
    }

    if (memory.size === 0) return [];

    // Find address range
    let minAddr = Infinity, maxAddr = -Infinity;
    for (const addr of memory.keys()) {
      if (addr < minAddr) minAddr = addr;
      if (addr > maxAddr) maxAddr = addr;
    }

    // Align to page boundaries
    const startAddr = Math.floor(minAddr / PAGE_SIZE) * PAGE_SIZE;
    const endAddr = Math.ceil((maxAddr + 1) / PAGE_SIZE) * PAGE_SIZE;

    // Build pages
    const pages = [];
    for (let addr = startAddr; addr < endAddr; addr += PAGE_SIZE) {
      const data = new Uint8Array(PAGE_SIZE);
      for (let i = 0; i < PAGE_SIZE; i++) {
        const b = memory.get(addr + i);
        data[i] = (b !== undefined) ? b : 0xFF;
      }
      pages.push({ address: addr, data });
    }

    return pages;
  };

  return { flash, parseIntelHex };
})();
