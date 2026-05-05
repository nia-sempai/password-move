#!/bin/bash
# Build Arduino Pro Micro firmware and copy hex to public/
# Requires: arduino-cli

set -e

BOARD_CPU="SparkFun:avr:promicro:cpu=16MHzatmega32U4"
SKETCH="firmware/password-move"
BUILD_DIR="build"
PUBLIC_DIR="public/firmware"

echo "=== Password Move Firmware Builder ==="

# Check arduino-cli
if ! command -v arduino-cli &> /dev/null; then
    echo "ERROR: arduino-cli not found. Install it:"
    echo "  curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | sh"
    exit 1
fi

# Install core if needed
echo "[1/4] Checking board support..."
arduino-cli core install sparkfun:avr 2>/dev/null || true

# Compile
echo "[2/4] Compiling firmware..."
arduino-cli compile \
    --fqbn "$BOARD_CPU" \
    --build-path "$BUILD_DIR" \
    "$SKETCH"

# Create output dir
mkdir -p "$PUBLIC_DIR"

# Copy hex
echo "[3/4] Copying hex file..."
cp "$BUILD_DIR"/*.hex "$PUBLIC_DIR/password-move.hex"
echo "  Sketch size: $(du -h "$PUBLIC_DIR/password-move.hex" | cut -f1)"

echo "[4/4] Done!"
echo "Firmware hex: $PUBLIC_DIR/password-move.hex"
echo ""
echo "Flash size:"
ls -lh "$PUBLIC_DIR/password-move.hex"
