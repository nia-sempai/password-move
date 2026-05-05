// STK500v1 protocol implementation for Arduino Caterina bootloader (ATmega32U4)
// Used by Pro Micro, Leonardo, Micro, etc.
// Based on avrdude stk500v1.c and Caterina bootloader source.

const STK500 = (() => {
  // Protocol constants
  const CRC_EOP = 0x20;

  const CMD_SIGN_ON         = 0x01;
  const CMD_SET_PARAMETER   = 0x40;
  const CMD_GET_PARAMETER   = 0x41;
  const CMD_SET_DEVICE      = 0x42;
  const CMD_SET_DEVICE_EXT  = 0x45;
  const CMD_ENTER_PROGMODE  = 0x50;
  const CMD_LEAVE_PROGMODE  = 0x51;
  const CMD_CHIP_ERASE      = 0x52;
  const CMD_LOAD_ADDRESS    = 0x55;
  const CMD_UNIVERSAL       = 0x56;
  const CMD_PROG_FLASH      = 0x60;
  const CMD_PROG_DATA       = 0x61;
  const CMD_PROG_FUSE       = 0x62;
  const CMD_PROG_LOCK       = 0x64;
  const CMD_PROG_PAGE       = 0x64;
  const CMD_READ_FLASH      = 0x70;
  const CMD_READ_DATA       = 0x71;
  const CMD_READ_FUSE       = 0x72;
  const CMD_READ_LOCK       = 0x74;
  const CMD_READ_PAGE       = 0x74;
  const CMD_READ_SIGN       = 0x75;
  const CMD_READ_OSCCAL     = 0x76;
  const CMD_READ_FUSE_EXT   = 0x77;
  const CMD_READ_OSCCAL_EXT = 0x78;

  // Response codes
  const STATUS_CMD_OK    = 0x00;
  const STATUS_CMD_TOUT  = 0x80;
  const STATUS_RDY_BSY   = 0x81;

  // STK answer constants
  const STK_OK       = 0x10;
  const STK_FAILED   = 0x11;
  const STK_UNKNOWN  = 0x12;
  const STK_NODEVICE = 0x13;
  const STK_INSYNC   = 0x14;
  const STK_NOSYNC   = 0x15;

  const SYNC_CRC_EOP = 0x20;

  // ATmega32U4 device params
  const PAGE_SIZE = 128;   // words? no — bytes. SPM_PAGESIZE for 32U4 is 128 bytes

  let port = null;
  let reader = null;
  let writer = null;

  // === Public API ===

  async function connect(serialPort) {
    port = serialPort;
    await port.open({ baudRate: 57600, dataBits: 8, stopBits: 1, parity: 'none' });
    reader = port.readable.getReader();
    writer = port.writable.getWriter();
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

  function isConnected() {
    return port !== null && port.readable && port.writable;
  }

  // === Raw send/receive ===

  async function sendCommand(cmd, data = []) {
    if (!writer) throw new Error('Port not open');

    const out = new Uint8Array(data.length + 2);
    out[0] = cmd;
    for (let i = 0; i < data.length; i++) out[i + 1] = data[i];
    out[out.length - 1] = CRC_EOP;

    await writer.write(out);
  }

  async function readResponse(timeout = 3000) {
    if (!reader) throw new Error('Port not open');

    const buf = [];
    const start = Date.now();

    // Read until CRC_EOP or timeout
    while ((Date.now() - start) < timeout) {
      try {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          for (const b of value) {
            buf.push(b);
            if (b === CRC_EOP) {
              // Got end of packet
              return parseResponse(buf);
            }
          }
        }
      } catch (e) {
        if (e.message?.includes('timeout')) continue;
        throw e;
      }
    }

    if (buf.length === 0) throw new Error('No response from device (timeout)');
    return parseResponse(buf);
  }

  function parseResponse(buf) {
    // Expect: STK_INSYNC, [data...], STK_OK/STK_FAILED, CRC_EOP
    if (buf.length < 3) throw new Error('Response too short: ' + buf.length + ' bytes');

    const insync = buf[0];
    if (insync !== STK_INSYNC) {
      const errs = {
        [STK_NOSYNC]: 'STK_NOSYNC',
        [STK_UNKNOWN]: 'STK_UNKNOWN',
        [STK_NODEVICE]: 'STK_NODEVICE',
      };
      throw new Error('No sync from device: 0x' + insync.toString(16) +
        (errs[insync] ? ' (' + errs[insync] + ')' : ''));
    }

    const lastData = buf[buf.length - 3]; // before status and CRC
    const status = buf[buf.length - 2];

    if (status === STK_OK) {
      return { ok: true, data: buf.slice(1, buf.length - 2), raw: buf };
    } else if (status === STK_FAILED) {
      throw new Error('Command failed (STK_FAILED)');
    } else {
      throw new Error('Unknown status: 0x' + status.toString(16));
    }
  }

  // === Protocol commands ===

  async function sync(tries = 10) {
    // Send CRC_EOP until we get a response
    for (let i = 0; i < tries; i++) {
      try {
        // Send a single CRC_EOP
        await writer.write(new Uint8Array([CRC_EOP]));

        // Try to read response
        await new Promise(r => setTimeout(r, 50));

      } catch (e) {
        // ignore, keep trying
      }
    }

    // Now send proper sync command
    await sendCommand(CMD_GET_PARAMETER, [0x80]); // get HW version
    try {
      const resp = await readResponse(2000);
      return resp;
    } catch (e) {
      // Try one more time with raw CRC_EOP
      await writer.write(new Uint8Array([CRC_EOP]));
      await new Promise(r => setTimeout(r, 100));
      await sendCommand(CMD_GET_PARAMETER, [0x81]); // get SW version
      return await readResponse(2000);
    }
  }

  async function setDevice() {
    // ATmega32U4 device descriptor (20 bytes)
    const params = [
      0x44, 0x00, // device code = ATmega32U4
      0x00,       // prog type = parallel
      0x01,       // par mode = 1
      0x01,       // polling = 1
      0x01,       // self timed = 1
      0x01,       // lock bytes = 1
      0x03,       // fuse bytes = 3
      0xff,       // flash poll val
      0xff,       // eeprom poll val
      0x00, 0x80, // page size = 128 (0x0080)
      0x04, 0x00, // eeprom size = 1024 (0x0400)
      0x00, 0x00, // flash size (unused)
      0x00, 0x00, // unused
      0x00, 0x00, // unused
    ];

    await sendCommand(CMD_SET_DEVICE, params);
    return await readResponse();
  }

  async function setDeviceExt() {
    const params = [
      0x05,       // command size
      0x00, 0x00, // eeprom page size
      0x00, 0x00, // unused
      0x00,       // unused
    ];
    await sendCommand(CMD_SET_DEVICE_EXT, params);
    return await readResponse();
  }

  async function enterProgMode() {
    await sendCommand(CMD_ENTER_PROGMODE);
    return await readResponse(5000);
  }

  async function leaveProgMode() {
    await sendCommand(CMD_LEAVE_PROGMODE);
    return await readResponse(1000);
  }

  async function loadAddress(byteAddr) {
    // STK500 uses WORD addresses — divide by 2
    const wordAddr = Math.floor(byteAddr / 2);
    const lo = wordAddr & 0xFF;
    const hi = (wordAddr >> 8) & 0xFF;
    await sendCommand(CMD_LOAD_ADDRESS, [lo, hi]);
    return await readResponse();
  }

  async function progPage(data, len) {
    // data must be exactly PAGE_SIZE bytes (128)
    const pageSize = PAGE_SIZE;
    if (len > pageSize) throw new Error('Page too large: ' + len);

    // Pad to page size with 0xFF
    const buf = new Array(pageSize).fill(0xFF);
    for (let i = 0; i < len; i++) buf[i] = data[i];

    // Protocol: size MSB, size LSB, memtype 'F' for flash
    const cmdData = [
      (pageSize >> 8) & 0xFF,
      pageSize & 0xFF,
      0x46, // 'F' for flash memory
      ...buf
    ];

    await sendCommand(CMD_PROG_PAGE, cmdData);
    return await readResponse(5000);
  }

  async function readPage(size) {
    const cmdData = [
      (size >> 8) & 0xFF,
      size & 0xFF,
      0x46, // 'F' for flash
    ];
    await sendCommand(CMD_READ_PAGE, cmdData);
    const resp = await readResponse(5000);
    // Response data contains the page content (after STK_INSYNC, before STK_OK)
    return resp;
  }

  async function readSignature() {
    await sendCommand(CMD_READ_SIGN);
    const resp = await readResponse();
    // Signature is 3 bytes: 0x1E 0x95 0x87 for ATmega32U4
    return resp.data;
  }

  // === High-level flash API ===

  async function programFlash(hexData) {
    // hexData: array of {address, data: Uint8Array}
    // Groups data into 128-byte pages

    const pages = buildPages(hexData);
    const totalPages = pages.length;

    for (let i = 0; i < totalPages; i++) {
      const page = pages[i];
      await loadAddress(page.address);
      await progPage(page.data, page.data.length);

      // Report progress via callback if set
      if (programFlash.onProgress) {
        programFlash.onProgress(Math.floor(((i + 1) / totalPages) * 100), i + 1, totalPages);
      }
    }

    return totalPages;
  }
  programFlash.onProgress = null;

  function buildPages(hexData) {
    // Merge all hex records into a flat memory map
    const memory = new Map(); // address -> byte

    for (const record of hexData) {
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
      let hasData = false;
      for (let i = 0; i < PAGE_SIZE; i++) {
        const b = memory.get(addr + i);
        if (b !== undefined) {
          data[i] = b;
          hasData = true;
        } else {
          data[i] = 0xFF; // erased state
        }
      }
      // Only include pages that have data (optimization: flash all pages anyway for safety)
      pages.push({ address: addr, data });
    }

    return pages;
  }

  return {
    // Constants
    PAGE_SIZE,
    CMD_PROG_PAGE, CMD_READ_PAGE,
    STK_OK, STK_FAILED, STK_INSYNC, CRC_EOP,

    // Connection
    connect, disconnect, isConnected,

    // Low-level
    sync, setDevice, setDeviceExt,
    enterProgMode, leaveProgMode,
    loadAddress, progPage, readPage,
    readSignature,

    // High-level
    programFlash,
  };
})();
