const effects = ['burst', 'cannons', 'rain'];
const colors = ['#167a91', '#37b99e', '#e3597c', '#efb23e', '#6f76e7', '#ee7a4c', '#248acd'];
let frame;
let canvas;

function between(min, max) {
  return min + (max - min) * Math.random();
}

function scatter(x, y, count, angle, spread, speed, delay = 0) {
  return Array.from({ length: count }, (_, index) => {
    const direction = angle + ((index + Math.random()) / count - 0.5) * spread;
    const velocity = between(speed * 0.44, speed);
    return {
      x, y,
      vx: Math.cos(direction) * velocity,
      vy: Math.sin(direction) * velocity,
      gravity: 190,
      delay: delay + between(0, 0.08),
      life: between(0.70, 1.26),
      size: between(3, 7),
      angle: between(0, 6),
      spin: between(-9, 9),
      color: colors[index % colors.length],
      ribbon: index % 6 === 0,
    };
  });
}

function makeParticles(effect, width, origin) {
  if (effect === 'burst') {
    return scatter(width / 2, origin, 65, -Math.PI / 2, Math.PI * 1.9, 450);
  }
  if (effect === 'cannons') {
    return [
      ...scatter(16, origin + 46, 34, -0.70, 1.34, 490),
      ...scatter(width - 16, origin + 46, 34, -2.44, 1.34, 490, 0.12),
    ];
  }

  const count = 44;
  return Array.from({ length: count }, (_, index) => ({
    x: (index + between(0.1, 0.9)) / count * width,
    y: between(-48, -6),
    vx: between(-18, 18),
    vy: between(82, 146),
    gravity: 137,
    delay: between(0, 0.49),
    life: between(1.05, 1.52),
    size: between(3, 6),
    angle: between(-0.8, 0.8),
    spin: between(-2.6, 2.6),
    color: colors[index % colors.length],
    ribbon: index % 3 !== 0,
  }));
}

function drawParticle(context, particle, age, falling) {
  const travel = falling ? age : -Math.expm1(-2.2 * age) / 2.2;
  const sway = falling ? (Math.sin(age * 4 + particle.angle) - Math.sin(particle.angle)) * 8 : 0;
  const x = particle.x + particle.vx * travel + sway;
  const y = particle.y + particle.vy * travel + particle.gravity * age * age / 2;
  const size = particle.size;

  context.save();
  context.translate(x, y);
  context.rotate(particle.angle + age * particle.spin);
  context.globalAlpha = Math.min(1, (1 - age / particle.life) * 3.4);
  if (particle.ribbon) {
    context.strokeStyle = particle.color;
    context.lineWidth = size * 0.55;
    context.lineCap = 'round';
    context.beginPath();
    context.moveTo(0, -size * 1.65);
    context.bezierCurveTo(size * 2, -size, -size * 2, size, 0, size * 1.65);
    context.stroke();
  } else {
    const flip = Math.max(0.32, Math.abs(Math.cos(particle.angle + age * 9)));
    context.fillStyle = particle.color;
    context.fillRect(-size * 0.5, -size * 0.72, size * flip, size * 1.44);
  }
  context.restore();
}

export function stopDownloadCelebration() {
  cancelAnimationFrame(frame);
  canvas?.remove();
  canvas = undefined;
}

export function playDownloadCelebration(anchor, region) {
  stopDownloadCelebration();
  if (document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  frame = requestAnimationFrame(() => animate(anchor, region));
}

function animate(anchor, region) {
  const { clientWidth, clientHeight } = document.documentElement;
  const bounds = region.getBoundingClientRect();
  const left = Math.max(0, bounds.left);
  const width = Math.min(clientWidth, bounds.right) - left;
  const margin = Math.min(56, clientHeight / 2);
  const center = Math.max(margin, Math.min(clientHeight - margin, anchor.getBoundingClientRect().top - 12));
  const top = Math.max(0, center - 184);
  const height = Math.min(clientHeight, center + 210) - top;
  if (width <= 0 || height <= 0) return;

  const layer = document.createElement('canvas');
  const context = layer.getContext('2d');
  if (!context) return;
  const effect = effects[Math.floor(Math.random() * effects.length)];
  layer.className = 'download-celebration';
  layer.dataset.effect = effect;
  layer.setAttribute('aria-hidden', 'true');
  Object.assign(layer.style, {
    left: left + 'px',
    top: top + 'px',
    width: width + 'px',
    height: height + 'px',
  });
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  layer.width = Math.round(width * scale);
  layer.height = Math.round(height * scale);
  context.setTransform(scale, 0, 0, scale, 0, 0);
  document.body.append(layer);
  canvas = layer;

  const particles = makeParticles(effect, width, center - top);
  const duration = Math.max(...particles.map(particle => particle.delay + particle.life));
  const falling = effect === 'rain';
  const start = performance.now();

  function draw(now) {
    const elapsed = (now - start) / 1000;
    if (elapsed >= duration) {
      stopDownloadCelebration();
      return;
    }
    context.clearRect(0, 0, width, height);
    for (const particle of particles) {
      const age = elapsed - particle.delay;
      if (age >= 0 && age < particle.life) drawParticle(context, particle, age, falling);
    }
    frame = requestAnimationFrame(draw);
  }

  frame = requestAnimationFrame(draw);
}
