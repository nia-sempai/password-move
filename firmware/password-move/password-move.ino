// Password Move - Arduino Pro Micro firmware
// Short press: type password (if enabled)
// Long press: toggle random mouse movement (if enabled)

#include <EEPROM.h>
#include <Keyboard.h>
#include <Mouse.h>

// === Pin definitions ===
#define BUTTON_PIN 2  // Connect button between pin 2 and GND (internal pullup)

// === Timing (ms) ===
#define SHORT_PRESS_MIN  30
#define SHORT_PRESS_MAX  800
#define LONG_PRESS_MIN   1000
#define DEBOUNCE_MS      20

// === EEPROM layout ===
#define EE_MAGIC_ADDR      0
#define EE_PASS_LEN_ADDR   1
#define EE_PASS_DATA_ADDR  2   // up to 32 bytes
#define EE_FLAGS_ADDR      34
#define EE_MAGIC           0xAA

// === Flags ===
#define FLAG_PASSWORD_ENABLED  0x01
#define FLAG_MOUSE_ENABLED     0x02

// === Constants ===
#define MAX_PASSWORD_LEN        32
#define MOUSE_MOVE_MIN_INTERVAL 1500
#define MOUSE_MOVE_MAX_INTERVAL 4000
#define MOUSE_MOVE_RANGE        8

// === Serial protocol commands ===
#define CMD_SET_PASSWORD  'P'   // P<len><data...>
#define CMD_SET_FLAGS     'F'   // F<flags>
#define CMD_SAVE          'S'   // S
#define CMD_READ          'R'   // R
#define CMD_RESET         'X'   // X

// === Global state ===
bool passwordEnabled = false;
bool mouseEnabled = false;
char password[MAX_PASSWORD_LEN + 1];
uint8_t passwordLen = 0;

bool mouseMoving = false;
unsigned long lastMouseMove = 0;
unsigned long nextMoveInterval = 0;

// Button state
unsigned long buttonPressStart = 0;
bool buttonPressed = false;
bool buttonHandled = false;

// LED feedback
unsigned long ledTimer = 0;
uint8_t ledBlinks = 0;
uint8_t ledBlinkCount = 0;
bool ledState = false;

// ============================================================
void setup() {
  // Init pins
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  pinMode(LED_BUILTIN_TX, OUTPUT);
  digitalWrite(LED_BUILTIN_TX, LOW);
  pinMode(LED_BUILTIN_RX, OUTPUT);
  digitalWrite(LED_BUILTIN_RX, LOW);

  // Read EEPROM config
  loadConfig();

  // Init USB HID
  Keyboard.begin();
  Mouse.begin();

  // Init serial for config
  Serial.begin(9600);
  while (!Serial); // Wait for serial on native USB
  delay(100);

  // Seed RNG
  randomSeed(analogRead(A0) ^ analogRead(A1) ^ micros());

  // Blink on boot
  blinkLED(2, 150);
}

// ============================================================
void loop() {
  checkButton();
  handleMouseMove();
  checkSerial();
  updateLED();
}

// ============================================================
// EEPROM config
// ============================================================
void loadConfig() {
  uint8_t magic = EEPROM.read(EE_MAGIC_ADDR);
  if (magic == EE_MAGIC) {
    passwordLen = EEPROM.read(EE_PASS_LEN_ADDR);
    if (passwordLen > MAX_PASSWORD_LEN) passwordLen = 0;

    for (uint8_t i = 0; i < passwordLen; i++) {
      password[i] = EEPROM.read(EE_PASS_DATA_ADDR + i);
    }
    password[passwordLen] = '\0';

    uint8_t flags = EEPROM.read(EE_FLAGS_ADDR);
    passwordEnabled = (flags & FLAG_PASSWORD_ENABLED);
    mouseEnabled = (flags & FLAG_MOUSE_ENABLED);
  } else {
    // No saved config - defaults
    passwordLen = 0;
    password[0] = '\0';
    passwordEnabled = false;
    mouseEnabled = true; // mouse toggle on by default
  }
}

void saveConfig() {
  EEPROM.write(EE_MAGIC_ADDR, EE_MAGIC);
  EEPROM.write(EE_PASS_LEN_ADDR, passwordLen);
  for (uint8_t i = 0; i < passwordLen; i++) {
    EEPROM.write(EE_PASS_DATA_ADDR + i, password[i]);
  }
  uint8_t flags = 0;
  if (passwordEnabled) flags |= FLAG_PASSWORD_ENABLED;
  if (mouseEnabled) flags |= FLAG_MOUSE_ENABLED;
  EEPROM.write(EE_FLAGS_ADDR, flags);
}

// ============================================================
// Button handling
// ============================================================
void checkButton() {
  bool currentState = (digitalRead(BUTTON_PIN) == LOW);

  if (currentState && !buttonPressed) {
    // Press started
    buttonPressed = true;
    buttonPressStart = millis();
    buttonHandled = false;

  } else if (!currentState && buttonPressed) {
    // Released
    buttonPressed = false;
    unsigned long duration = millis() - buttonPressStart;

    if (!buttonHandled && duration >= SHORT_PRESS_MIN) {
      if (duration < LONG_PRESS_MIN) {
        handleShortPress();
      } else {
        handleLongPress();
      }
    }

  } else if (currentState && buttonPressed && !buttonHandled) {
    // Still held - check for long press threshold
    if (millis() - buttonPressStart >= LONG_PRESS_MIN) {
      handleLongPress();
      buttonHandled = true;
    }
  }
}

void handleShortPress() {
  if (passwordEnabled && passwordLen > 0) {
    blinkLED(1, 30);
    Keyboard.print(password);
  }
}

void handleLongPress() {
  if (mouseEnabled) {
    mouseMoving = !mouseMoving;
    blinkLED(mouseMoving ? 2 : 1, 100);

    if (mouseMoving) {
      nextMoveInterval = random(MOUSE_MOVE_MIN_INTERVAL, MOUSE_MOVE_MAX_INTERVAL);
      lastMouseMove = millis();
    }
  }
}

// ============================================================
// Mouse movement
// ============================================================
void handleMouseMove() {
  if (!mouseMoving) return;

  unsigned long now = millis();
  if (now - lastMouseMove >= nextMoveInterval) {
    int8_t dx = random(-MOUSE_MOVE_RANGE, MOUSE_MOVE_RANGE + 1);
    int8_t dy = random(-MOUSE_MOVE_RANGE, MOUSE_MOVE_RANGE + 1);
    Mouse.move(dx, dy, 0);
    lastMouseMove = now;
    nextMoveInterval = random(MOUSE_MOVE_MIN_INTERVAL, MOUSE_MOVE_MAX_INTERVAL);
  }
}

// ============================================================
// Serial configuration protocol
// ============================================================
void checkSerial() {
  if (Serial.available() < 1) return;

  char cmd = Serial.read();

  switch (cmd) {
    case CMD_SET_PASSWORD: {
      unsigned long t = millis() + 500;
      while (!Serial.available() && millis() < t);
      if (!Serial.available()) { Serial.write('E'); return; }

      uint8_t len = Serial.read();
      if (len > MAX_PASSWORD_LEN) len = MAX_PASSWORD_LEN;

      uint8_t i = 0;
      t = millis() + 1000;
      while (i < len && millis() < t) {
        if (Serial.available()) {
          password[i++] = Serial.read();
        }
      }
      passwordLen = i;
      password[i] = '\0';
      Serial.write('O');
      Serial.write('K');
      break;
    }

    case CMD_SET_FLAGS: {
      unsigned long t = millis() + 500;
      while (!Serial.available() && millis() < t);
      if (!Serial.available()) { Serial.write('E'); return; }

      uint8_t flags = Serial.read();
      passwordEnabled = (flags & FLAG_PASSWORD_ENABLED);
      mouseEnabled = (flags & FLAG_MOUSE_ENABLED);
      Serial.write('O');
      Serial.write('K');
      break;
    }

    case CMD_SAVE:
      saveConfig();
      mouseMoving = false; // stop mouse on save
      Serial.write('O');
      Serial.write('K');
      break;

    case CMD_READ: {
      Serial.write('C');
      uint8_t flags = 0;
      if (passwordEnabled) flags |= FLAG_PASSWORD_ENABLED;
      if (mouseEnabled) flags |= FLAG_MOUSE_ENABLED;
      Serial.write(flags);
      Serial.write(passwordLen);
      Serial.write((uint8_t*)password, passwordLen);
      break;
    }

    case CMD_RESET:
      delay(50);
      asm volatile ("jmp 0x0000");
      break;
  }
}

// ============================================================
// LED feedback
// ============================================================
void blinkLED(uint8_t count, uint16_t dur) {
  ledBlinkCount = count * 2;
  ledTimer = millis();
  ledBlinks = 0;
  ledState = true;
  digitalWrite(LED_BUILTIN_TX, HIGH);
}

void updateLED() {
  if (ledBlinks >= ledBlinkCount) return;

  uint16_t dur = 100;
  if (millis() - ledTimer >= dur) {
    ledTimer = millis();
    ledBlinks++;
    ledState = !ledState;
    digitalWrite(LED_BUILTIN_TX, ledState ? HIGH : LOW);
  }
}
