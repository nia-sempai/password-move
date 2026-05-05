// Matrix rain background effect
const Matrix = (() => {
  let canvas, ctx;
  let drops = [];
  let fontSize = 14;
  let columns = 0;
  let animId;
  let chars = '';

  // Katakana + latin + digits
  const katakana = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン';
  const latin = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const digits = '0123456789';
  const symbols = '{}[]()<>|/_+-*=$@#%&';

  function init() {
    canvas = document.getElementById('matrix');
    ctx = canvas.getContext('2d');
    chars = katakana + latin + digits + symbols;
    resize();
  }

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    fontSize = window.innerWidth < 600 ? 10 : 14;
    columns = Math.floor(canvas.width / fontSize) + 1;
    drops = [];
    for (let i = 0; i < columns; i++) {
      drops[i] = Math.random() * -100;
    }
  }

  function draw() {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.05)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#00ff41';
    ctx.font = fontSize + 'px monospace';

    for (let i = 0; i < drops.length; i++) {
      const char = chars[Math.floor(Math.random() * chars.length)];
      const x = i * fontSize;
      const y = drops[i] * fontSize;

      // Head character brighter
      ctx.fillStyle = '#00ff41';
      ctx.fillText(char, x, y);

      // Trail
      ctx.fillStyle = 'rgba(0, 255, 65, 0.15)';
      ctx.fillText(chars[Math.floor(Math.random() * chars.length)], x, y - fontSize);

      if (y > canvas.height && Math.random() > 0.975) {
        drops[i] = 0;
      }
      drops[i]++;
    }
  }

  function loop() {
    draw();
    animId = requestAnimationFrame(loop);
  }

  function start() {
    if (!canvas) init();
    if (!animId) loop();
  }

  function stop() {
    if (animId) {
      cancelAnimationFrame(animId);
      animId = null;
    }
  }

  window.addEventListener('resize', resize);

  return { start, stop, resize };
})();

Matrix.start();
