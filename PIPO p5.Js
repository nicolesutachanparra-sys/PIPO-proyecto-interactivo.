/*
  PIPO — Experiencia interactiva de movimiento, estímulos y autorregulación.
Diana Barrera Bolivar
Nicole Sutachán Parra 
DISEÑO INTERACTIVO 
  CÓMO ESTÁ ORGANIZADO ESTE ARCHIVO
  1. CONFIGURACIÓN: valores que controlan el movimiento, la deformación y el sonido.
  2. MOVIMIENTO: calcula qué tan rápido y brusco se mueve el cursor.
  3. SONIDO: genera el audio de la experiencia.
  4. PIPO: construye y anima el personaje.
  5. FONDO: cambia gradualmente de un ambiente tranquilo a uno saturado.
  6. PANTALLAS INICIALES: portada, información del proyecto y advertencia.
  7. EXPERIENCIA: ejecuta la animación principal y los mensajes de sobreestimulación.
  8. CONTROLES: gestiona los clics, el silencio y el cambio de tamaño de pantalla.

  El código conserva las imágenes originales incrustadas. Por eso, las dos líneas
  de loadImage() dentro de preload() son muy largas: contienen los archivos PNG.
*/

// -----------------------------------------------------------------------------
// 1. CONFIGURACIÓN GENERAL
// -----------------------------------------------------------------------------
// Estos valores permiten ajustar la física del personaje y la respuesta al movimiento.
const CONFIG = {
  JOINTS: 56,                       // Cantidad de segmentos que forman el cuerpo de Pipo.
  LENGTH_FRAC: 0.8,                 // Longitud del cuerpo en relación con la pantalla.
  BEND: 0.1,                        // Flexibilidad de la estructura.
  DAMP: 0.985,                      // Pérdida de velocidad en cada movimiento.
  UP: 0.012,                        // Tendencia de los segmentos a subir.
  HEAD_K: 0.014,                    // Fuerza con la que la cabeza sigue al cursor.
  WAVE: 0.02,                       // Ondulación natural del cuerpo.
  ACCUMULATOR_RISE_TIME: 2.8,       // Tiempo aproximado para acumular sobreestimulación.
  ACCUMULATOR_DECAY_TIME: 7.5,      // Tiempo de recuperación cuando baja la actividad.
  VELOCITY_THRESHOLD: 450,          // Velocidad a partir de la cual aumenta la estimulación.
  JERK_WEIGHT: 0.4,                 // Peso de los cambios bruscos de dirección.
  MASTER_VOLUME: 0.5,               // Volumen general del audio.
  BASE_FREQ: 110.0                  // Frecuencia base de los sonidos.
};


// -----------------------------------------------------------------------------
// 2. SEGUIMIENTO DEL MOVIMIENTO
// -----------------------------------------------------------------------------
// MotionTracker mide la velocidad, aceleración y brusquedad del cursor.
// Con esos datos calcula un valor de alteración entre 0 (calma) y 1 (saturación).
class MotionTracker {
  constructor() {
    this.x = width / 2;
    this.y = height / 2;
    this.prevX = this.x;
    this.prevY = this.y;
    this.vx = 0;
    this.vy = 0;
    this.speed = 0;
    this.accel = 0;
    this.jerk = 0;
    this.alteration = 0;
    this.lastTime = performance.now() / 1000;
  }

  update(mx, my) {
    // 2.1. Calcula cuánto tiempo pasó desde la última lectura del cursor.
    const now = performance.now() / 1000;
    const dt = Math.max(0.001, now - this.lastTime);
    this.lastTime = now;

    // 2.2. Actualiza la posición y calcula el desplazamiento.
    this.x = mx;
    this.y = my;
    const dx = this.x - this.prevX;
    const dy = this.y - this.prevY;

    // 2.3. Suaviza la velocidad para evitar cambios demasiado repentinos en la medición.
    this.speed = this.speed * 0.7 + (Math.hypot(dx, dy) / dt) * 0.3;

    // 2.4. Calcula la aceleración y los cambios de dirección.
    const previousVx = this.vx;
    const previousVy = this.vy;
    this.vx = dx / dt;
    this.vy = dy / dt;
    this.accel = Math.hypot(
      (this.vx - previousVx) / dt,
      (this.vy - previousVy) / dt
    );

    let angleDifference = Math.abs(
      Math.atan2(this.vy, this.vx) - Math.atan2(previousVy, previousVx)
    );
    if (angleDifference > Math.PI) {
      angleDifference = Math.PI * 2 - angleDifference;
    }
    this.jerk = angleDifference * this.speed * CONFIG.JERK_WEIGHT;

    // 2.5. Convierte la velocidad y la brusquedad en un nivel de estimulación.
    const stimulation = Math.min(
      1,
      Math.max(0, (this.speed - CONFIG.VELOCITY_THRESHOLD) / 1500) +
      Math.min(1, this.jerk / 3000)
    );

    // 2.6. La alteración aumenta con el movimiento intenso y disminuye con la pausa.
    if (stimulation > 0.05) {
      this.alteration += stimulation / CONFIG.ACCUMULATOR_RISE_TIME * dt;
    } else {
      this.alteration -= dt / CONFIG.ACCUMULATOR_DECAY_TIME;
    }

    this.alteration = Math.min(1, Math.max(0, this.alteration));
    this.prevX = this.x;
    this.prevY = this.y;
  }
}


// -----------------------------------------------------------------------------
// 3. MOTOR DE AUDIO
// -----------------------------------------------------------------------------
// AudioEngine crea sonidos con Web Audio API. El ritmo y el carácter del sonido
// cambian a medida que aumenta o disminuye el nivel de alteración.
class AudioEngine {
  constructor() {
    this.ctx = null;
    this.isMuted = false;
    this.initialized = false;
    this.next = 0;
    this.step = 0;
  }

  // 3.1. Inicializa el contexto de audio después de la primera acción del usuario.
  // Los navegadores suelen bloquear el audio automático antes de un clic.
  init() {
    if (this.initialized) return;

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    const context = this.ctx = new AudioContextClass();
    const now = context.currentTime;

    // Volumen maestro y compresor para controlar los picos de sonido.
    this.masterGain = context.createGain();
    this.masterGain.gain.setValueAtTime(0, now);
    this.masterGain.gain.linearRampToValueAtTime(CONFIG.MASTER_VOLUME, now + 2);

    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.ratio.value = 12;
    this.masterGain.connect(limiter);
    limiter.connect(context.destination);

    // 3.2. Crea una pequeña reverberación para dar profundidad al sonido.
    const reverbLength = context.sampleRate * 2.2;
    const impulseBuffer = context.createBuffer(2, reverbLength, context.sampleRate);

    for (let channel = 0; channel < 2; channel++) {
      const channelData = impulseBuffer.getChannelData(channel);
      for (let i = 0; i < reverbLength; i++) {
        channelData[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / reverbLength, 2.5);
      }
    }

    this.rev = context.createConvolver();
    this.rev.buffer = impulseBuffer;
    this.revG = context.createGain();
    this.revG.gain.value = 0.45;
    this.rev.connect(this.revG);
    this.revG.connect(this.masterGain);

    // 3.3. Prepara ruido blanco para los sonidos de percusión.
    const noiseBuffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
    const noiseData = noiseBuffer.getChannelData(0);
    for (let i = 0; i < noiseData.length; i++) {
      noiseData[i] = Math.random() * 2 - 1;
    }
    this.nbuf = noiseBuffer;

    // 3.4. Crea una base de tres osciladores que cambia con la alteración.
    this.padF = context.createBiquadFilter();
    this.padF.type = 'lowpass';
    this.padF.frequency.value = 400;

    this.padG = context.createGain();
    this.padG.gain.value = 0.12;

    this.pads = [0, 7, 12].map((semitone, index) => {
      const oscillator = context.createOscillator();
      oscillator.type = 'sawtooth';
      oscillator.frequency.value = CONFIG.BASE_FREQ * Math.pow(2, semitone / 12) *
        (1 + (index - 1) * 0.004);
      oscillator.connect(this.padF);
      oscillator.start();
      return oscillator;
    });

    this.padF.connect(this.padG);
    this.padG.connect(this.masterGain);
    this.padG.connect(this.rev);

    this.A = 0;
    this.next = now + 0.2;
    this.initialized = true;
  }

  // 3.5. Genera un tono breve con frecuencia, duración, forma de onda y volumen.
  tone(frequency, startTime, duration, waveType, volume) {
    const context = this.ctx;
    const oscillator = context.createOscillator();
    const gain = context.createGain();

    oscillator.type = waveType;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0, startTime);
    gain.gain.linearRampToValueAtTime(volume, startTime + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    oscillator.connect(gain);
    gain.connect(this.masterGain);
    gain.connect(this.rev);
    oscillator.start(startTime);
    oscillator.stop(startTime + duration + 0.05);
  }

  // 3.6. Sonido grave de percusión.
  kick(startTime, volume) {
    const context = this.ctx;
    const oscillator = context.createOscillator();
    const gain = context.createGain();

    oscillator.frequency.setValueAtTime(150, startTime);
    oscillator.frequency.exponentialRampToValueAtTime(42, startTime + 0.14);
    gain.gain.setValueAtTime(volume, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.22);

    oscillator.connect(gain);
    gain.connect(this.masterGain);
    oscillator.start(startTime);
    oscillator.stop(startTime + 0.25);
  }

  // 3.7. Sonido de ruido filtrado para simular un golpe o un chasquido.
  hat(startTime, volume, highPassFrequency) {
    const context = this.ctx;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();

    source.buffer = this.nbuf;
    filter.type = 'highpass';
    filter.frequency.value = highPassFrequency;
    gain.gain.setValueAtTime(volume, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.05);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    source.start(startTime);
    source.stop(startTime + 0.06);
  }

  // 3.8. Elige notas y percusiones según el nivel de alteración.
  playStep(startTime, alteration) {
    const stepIndex = this.step++;
    const scale = alteration < 0.45
      ? [0, 2, 4, 7, 9]
      : [0, 1, 4, 5, 7, 8, 10];

    const octave = alteration > 0.5 && Math.random() < alteration * 0.5 ? 2 : 1;
    const degree = scale[Math.floor(Math.random() * scale.length)];
    const frequency = 261.6 * Math.pow(2, degree / 12) * octave * (1 + alteration * 0.12);

    if (alteration < 0.45) {
      // Estado tranquilo: notas largas y suaves.
      if (stepIndex % 2 === 0 || Math.random() < 0.2) {
        this.tone(frequency, startTime, 1.6 - alteration, 'sine', 0.12 + alteration * 0.1);
      }
      if (stepIndex % 8 === 0) {
        this.tone(frequency / 2, startTime, 2.5, 'triangle', 0.08);
      }
    } else {
      // Estado alterado: tonos más cortos y sonidos con mayor presencia.
      this.tone(frequency, startTime, 0.12, stepIndex % 2 ? 'square' : 'sawtooth', 0.05 + alteration * 0.05);
      if (Math.random() < alteration - 0.3) {
        this.tone(frequency * 1.498, startTime, 0.1, 'triangle', 0.05);
      }
    }

    if (alteration > 0.3 && stepIndex % 4 === 0) {
      this.kick(startTime, 0.35 + alteration * 0.4);
    }
    if (alteration > 0.5 && stepIndex % 2 === 1) {
      this.hat(startTime, 0.08 + alteration * 0.12, 6000 + alteration * 3000);
    }
    if (alteration > 0.65 && Math.random() < (alteration - 0.5) * 0.7) {
      // Pequeños cortes y frecuencias agudas cuando la experiencia se satura.
      this.hat(startTime, 0.15, 3000);
      this.tone(900 + Math.random() * 3000 * alteration, startTime, 0.05, 'square', 0.04);
    }
    if (alteration > 0.5 && stepIndex % 16 === 15) {
      this.tone(110 * (1 + alteration), startTime, 0.6, 'sawtooth', 0.06);
    }
  }

  // 3.9. Mantiene el ritmo y modifica el filtro y la afinación de la base.
  update(alteration, speed) {
    if (!this.initialized) return;

    const context = this.ctx;
    const now = context.currentTime;
    const level = Math.min(1, Math.max(0, alteration));

    this.padF.frequency.setTargetAtTime(300 + level * 3500 + speed * 0.3, now, 0.1);
    this.padG.gain.setTargetAtTime(0.1 + level * 0.1, now, 0.2);
    this.pads.forEach((oscillator, index) => {
      oscillator.detune.setTargetAtTime((index - 1) * (6 + level * 80), now, 0.2);
    });

    const bpm = 62 + 114 * Math.pow(level, 0.9);
    const beatDuration = 60 / bpm / 2;
    if (this.next < now - 0.2) this.next = now;

    while (this.next < now + 0.15) {
      if (!this.isMuted) {
        this.playStep(this.next, level);
      } else {
        this.step++;
      }
      this.next += beatDuration;
    }
  }

  // 3.10. Sonido que acompaña algunos cambios del cuerpo de Pipo.
  playBoneClick() {
    if (!this.initialized || this.isMuted) return;
    const now = this.ctx.currentTime;
    this.tone(1200, now, 0.05, 'triangle', 0.25);
    this.hat(now, 0.3, 2000);
  }

  // 3.11. Activa o desactiva el audio con la tecla M.
  toggleMute() {
    if (!this.initialized) return;
    this.isMuted = !this.isMuted;
    this.masterGain.gain.setTargetAtTime(
      this.isMuted ? 0 : CONFIG.MASTER_VOLUME,
      this.ctx.currentTime,
      0.1
    );
  }
}


// -----------------------------------------------------------------------------
// 4. PERSONAJE PIPO
// -----------------------------------------------------------------------------
// El cuerpo se construye con segmentos conectados. La cabeza sigue la posición
// del cursor y el resto del cuerpo responde con una deformación elástica.
class PipoCharacter {
  constructor() {
    this.N = CONFIG.JOINTS;
    this.ribs = [false, false, false];
    this.parts = [];
    this.rings = [];
    this.cool = 0;
    this.build();
  }

  // 4.1. Crea los puntos que forman el cuerpo y fija su extremo inferior.
  build() {
    const count = this.N;
    this.L = min(height * CONFIG.LENGTH_FRAC, width * 0.95 * imgL.height / imgL.width);
    this.seg = this.L / (count - 1);
    this.bodyW = this.L * imgL.width / imgL.height;
    this.anchor = { x: width / 2, y: height + this.seg * 4 };
    this.P = [];

    for (let i = 0; i < count; i++) {
      const y = this.anchor.y - (count - 1 - i) * this.seg;
      this.P.push({ x: this.anchor.x, y, px: this.anchor.x, py: y });
    }

    this.head = { x: width / 2, y: this.P[0].y, vx: 0, vy: 0 };
  }

  // 4.2. Actualiza la cabeza, la cuerda y los efectos relacionados con el movimiento.
  update(targetX, targetY, alteration, tracker, audio, dt, time) {
    const count = this.N;
    const points = this.P;
    const segmentLength = this.seg;
    const anchor = this.anchor;
    const head = this.head;
    const frameFactor = dt * 60;

    this.ph = (this.ph || 0) + dt * (2 + 24 * alteration);

    // La cabeza se acerca al cursor con una respuesta elástica.
    const headForce = CONFIG.HEAD_K + alteration * 0.03;
    head.vx += (targetX - head.x) * headForce * frameFactor;
    head.vy += (targetY - head.y) * headForce * frameFactor;

    const damping = Math.pow(0.86 - 0.05 * alteration, frameFactor);
    head.vx *= damping;
    head.vy *= damping;
    head.x += head.vx * frameFactor;
    head.y += head.vy * frameFactor;

    // Evita que la cabeza se aleje demasiado del punto de anclaje.
    const headX = head.x - anchor.x;
    const headY = head.y - anchor.y;
    const headDistance = Math.hypot(headX, headY);
    const maxDistance = this.L * 0.97;

    if (headDistance > maxDistance) {
      head.x = anchor.x + headX / headDistance * maxDistance;
      head.y = anchor.y + headY / headDistance * maxDistance;
    }

    // Simulación tipo Verlet: cada segmento conserva parte de su movimiento anterior.
    for (let i = 1; i < count - 1; i++) {
      const point = points[i];
      const position = i / count;
      const velocityX = (point.x - point.px) * CONFIG.DAMP;
      const velocityY = (point.y - point.py) * CONFIG.DAMP;
      point.px = point.x;
      point.py = point.y;

      const wave = Math.sin(i * (0.28 + 0.4 * alteration) - this.ph) *
        segmentLength * CONFIG.WAVE * (0.25 + alteration * 6) * (0.3 + position);
      const noiseOffset = (noise(i * 0.2, time * (0.6 + 2 * alteration)) - 0.5) *
        segmentLength * 0.05 * (1 + alteration * 6);

      point.x += velocityX + wave + noiseOffset;
      point.y += velocityY - segmentLength * CONFIG.UP * (1 - 0.5 * alteration);
    }

    // Los extremos permanecen fijados a la cabeza y al anclaje inferior.
    const pinEndpoints = () => {
      points[0].x = head.x;
      points[0].y = head.y;
      points[count - 1].x = anchor.x;
      points[count - 1].y = anchor.y;
    };
    pinEndpoints();

    // Repite las restricciones para conservar la longitud y la curvatura del cuerpo.
    for (let iteration = 0; iteration < 9; iteration++) {
      for (let i = 0; i < count - 1; i++) {
        const pointA = points[i];
        const pointB = points[i + 1];
        const dx = pointB.x - pointA.x;
        const dy = pointB.y - pointA.y;
        const distance = Math.hypot(dx, dy) || 1;
        const difference = (distance - segmentLength) / distance;
        const weightA = i === 0 ? 0 : 0.5;
        const weightB = i + 1 === count - 1 ? 0 : 0.5;
        const totalWeight = weightA + weightB;
        if (!totalWeight) continue;

        pointA.x += dx * difference * weightA / totalWeight;
        pointA.y += dy * difference * weightA / totalWeight;
        pointB.x -= dx * difference * weightB / totalWeight;
        pointB.y -= dy * difference * weightB / totalWeight;
      }

      const bendStrength = CONFIG.BEND * (1 - 0.6 * alteration);
      for (let i = 0; i < count - 2; i++) {
        const pointA = points[i];
        const pointB = points[i + 2];
        const dx = pointB.x - pointA.x;
        const dy = pointB.y - pointA.y;
        const distance = Math.hypot(dx, dy) || 1;
        const minimumDistance = 1.9 * segmentLength;

        if (distance < minimumDistance) {
          const offset = (minimumDistance - distance) / distance * bendStrength * 0.5;
          if (i > 0) {
            pointA.x -= dx * offset;
            pointA.y -= dy * offset;
          }
          if (i + 2 < count - 1) {
            pointB.x += dx * offset;
            pointB.y += dy * offset;
          }
        }
      }
      pinEndpoints();
    }

    // Los sonidos y anillos aparecen al alcanzar ciertos niveles de alteración.
    if (audio) {
      [0.42, 0.5, 0.58].forEach((threshold, index) => {
        if (alteration > threshold && !this.ribs[index]) {
          audio.playBoneClick();
          this.ribs[index] = true;
        }
      });
      if (alteration < 0.35) this.ribs = [false, false, false];
    }

    this.cool -= dt;
    if (tracker.jerk > 1500 && this.cool < 0 && alteration > 0.2) {
      this.rings.push({
        x: points[0].x,
        y: points[0].y,
        r: 10,
        h: (time * 14 + 200) % 360
      });
      this.cool = 0.5;
    }

    // Partículas que salen del cuerpo cuando aumenta la actividad.
    for (let n = 0; n < alteration * alteration * 10; n++) {
      const point = points[floor(random(count - 1))];
      this.parts.push({
        x: point.x,
        y: point.y,
        vx: random(-1, 1) * (1 + alteration * 4),
        vy: random(-1, 1) * (1 + alteration * 4),
        l: 1,
        h: (time * 14 + 200 + random(-60, 60)) % 360,
        s: random(2, 7)
      });
    }

    if (this.parts.length > 900) {
      this.parts.splice(0, this.parts.length - 900);
    }
  }

  // 4.3. Dibuja el cuerpo por fragmentos de la ilustración original.
  // La imagen clara se mezcla con la versión oscura a medida que aumenta la alteración.
  drawBody(graphics, alteration, time) {
    const points = this.P;
    const segmentCount = this.N - 1;
    const imageSegmentHeight = imgL.height / segmentCount;
    const context = graphics.drawingContext;
    const hue = (time * 14 + 200) % 360;

    graphics.clear();

    for (let layer = 0; layer < 2; layer++) {
      const imageToDraw = layer ? imgD : imgL;

      for (let i = 0; i < segmentCount; i++) {
        let alpha = 1;

        if (layer) {
          const darkness = alteration * 1.5 - (1 - i / segmentCount) * 0.8 - 0.05 +
            (noise(i * 0.12, time * 0.35) - 0.5) * 0.55;
          alpha = constrain(darkness * 2.6, 0, 1);
          if (alpha < 0.01) continue;
        }

        const angle = Math.atan2(
          points[i + 1].y - points[i].y,
          points[i + 1].x - points[i].x
        ) - HALF_PI;
        const bodyWidth = this.bodyW * (
          1 + 0.28 * alteration * Math.sin(i * 0.5 - (this.ph || 0) * 0.7)
        );
        const offsetX = Math.cos(angle) * Math.sin(i * 0.6 - (this.ph || 0) * 0.8) *
          alteration * this.seg * 1.4;
        const offsetY = Math.sin(angle) * Math.sin(i * 0.6 - (this.ph || 0) * 0.8) *
          alteration * this.seg * 1.4;

        context.globalAlpha = alpha;
        graphics.push();
        graphics.translate(points[i].x + offsetX, points[i].y + offsetY);
        graphics.rotate(angle);
        graphics.image(
          imageToDraw,
          -bodyWidth / 2,
          0,
          bodyWidth,
          this.seg * 1.7,
          0,
          i * imageSegmentHeight,
          imageToDraw.width,
          min(imageSegmentHeight * 1.7, imageToDraw.height - i * imageSegmentHeight)
        );
        graphics.pop();
      }
    }

    // Aplica un degradado de color que crece con la alteración.
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-atop';
    const colorGradient = context.createLinearGradient(
      width / 2 + Math.cos(time * 0.7) * width,
      height / 2 + Math.sin(time * 0.7) * height,
      width / 2 - Math.cos(time * 0.7) * width,
      height / 2 - Math.sin(time * 0.7) * height
    );

    for (let step = 0; step < 7; step++) {
      colorGradient.addColorStop(
        step / 6,
        `hsla(${(hue * 3 + step * 60) % 360},100%,55%,${sstep(alteration * 1.3) * 0.9})`
      );
    }
    context.fillStyle = colorGradient;
    context.fillRect(0, 0, width, height);

    // Añade una textura en los niveles altos de alteración.
    if (alteration > 0.35) {
      context.globalAlpha = sstep((alteration - 0.35) * 1.5) * 0.7;
      const pattern = context.createPattern(tB.elt, 'repeat');
      pattern.setTransform(
        new DOMMatrix()
          .translate(time * 90, time * 60)
          .rotate(time * 20)
          .scale(1 + 0.5 * Math.sin(time * 1.3))
      );
      context.fillStyle = pattern;
      context.fillRect(0, 0, width, height);
    }

    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-over';
  }

  // 4.4. Dibuja las partículas y los anillos que deja el movimiento brusco.
  drawFx(context, alteration, time, dt) {
    const frameFactor = dt * 60;
    context.globalCompositeOperation = 'lighter';

    for (let i = this.parts.length - 1; i >= 0; i--) {
      const particle = this.parts[i];
      particle.x += particle.vx * frameFactor;
      particle.y += particle.vy * frameFactor;
      particle.l -= dt * (0.5 + 0.4 * (1 - alteration));

      if (particle.l <= 0) {
        this.parts.splice(i, 1);
        continue;
      }

      context.fillStyle = `hsla(${particle.h},90%,60%,${particle.l * 0.6})`;
      context.beginPath();
      context.arc(particle.x, particle.y, particle.s * particle.l, 0, TWO_PI);
      context.fill();
    }

    const maxRingSize = min(width, height) * 0.8;
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const ring = this.rings[i];
      ring.r += dt * 500;

      if (ring.r > maxRingSize) {
        this.rings.splice(i, 1);
        continue;
      }

      context.strokeStyle = `hsla(${ring.h},90%,65%,${0.5 * (1 - ring.r / maxRingSize)})`;
      context.lineWidth = 3 + alteration * 6;
      context.beginPath();
      context.arc(ring.x, ring.y, ring.r, 0, TWO_PI);
      context.stroke();
    }

    context.globalCompositeOperation = 'source-over';
  }
}


// -----------------------------------------------------------------------------
// 5. FONDO Y UTILIDADES VISUALES
// -----------------------------------------------------------------------------
// sstep suaviza las transiciones. genTile dibuja patrones que aparecen cuando
// aumenta la actividad; drawBackground mezcla esos patrones con un fondo pastel.
const sstep = (value) => {
  value = constrain(value, 0, 1);
  return value * value * (3 - 2 * value);
};

function genTile(tileGraphics) {
  tileGraphics.background(random(360), 60, random(60, 95), 1);
  const tileSize = 180;

  for (let n = 0; n < 34; n++) {
    const x = random(tileSize);
    const y = random(tileSize);
    const w = random(20, 95);
    const h = random(8, 32);
    const rotation = random(TWO_PI);

    tileGraphics.noStroke();
    tileGraphics.fill(random(360), random(70, 100), random(55, 100), 0.95);

    for (const offsetX of [-tileSize, 0, tileSize]) {
      for (const offsetY of [-tileSize, 0, tileSize]) {
        tileGraphics.push();
        tileGraphics.translate(x + offsetX, y + offsetY);
        tileGraphics.rotate(rotation);
        tileGraphics.ellipse(0, 0, w, h);
        tileGraphics.fill(random(360), 90, 100, 0.9);
        tileGraphics.ellipse(w * 0.1, 0, w * 0.45, h * 0.4);
        tileGraphics.pop();
      }
    }
  }
}

function drawBackground(context, alteration, time) {
  context.globalCompositeOperation = 'source-over';
  context.globalAlpha = 1;

  // 5.1. Fondo base en tonos suaves.
  const backgroundGradient = context.createLinearGradient(0, 0, 0, height);
  backgroundGradient.addColorStop(0, `hsl(${135 + Math.sin(time * 0.2) * 20},65%,92%)`);
  backgroundGradient.addColorStop(1, `hsl(${345 + Math.sin(time * 0.17) * 20},70%,94%)`);
  context.fillStyle = backgroundGradient;
  context.fillRect(0, 0, width, height);

  // 5.2. Regenera los patrones cuando cambia el ciclo de animación.
  const patternAlpha = sstep((alteration - 0.25) * 1.7);
  [tA, tB].forEach((tileGraphics, index) => {
    const generation = floor(tp + (index ? 0.5 : 0));
    if (lastGen[index] !== generation) {
      genTile(tileGraphics);
      lastGen[index] = generation;
    }
  });

  // 5.3. Mueve, gira y mezcla los patrones con el fondo.
  if (patternAlpha > 0.01) {
    [[tA, tp % 1, 1], [tB, (tp + 0.5) % 1, -1]].forEach(([tileGraphics, phase, direction], index) => {
      const pattern = context.createPattern(tileGraphics.elt, 'repeat');
      pattern.setTransform(
        new DOMMatrix()
          .translate(mv * (25 + 60 * alteration) * alteration * direction,
            mv * (17 + 40 * alteration) * alteration)
          .rotate(Math.sin(mv * 0.5 + index) * 25 * alteration)
          .scale(1 + 0.3 * Math.sin(time * 0.5 + index) + (index ? 0.6 : 0))
      );

      context.globalAlpha = patternAlpha * Math.pow(Math.sin(PI * phase), 2) * 0.95;
      context.fillStyle = pattern;
      context.fillRect(0, 0, width, height);
    });
    context.globalAlpha = 1;
  }
}


// -----------------------------------------------------------------------------
// 6. VARIABLES GENERALES Y CARGA DE RECURSOS
// -----------------------------------------------------------------------------
// Estas variables se comparten entre las pantallas iniciales y la experiencia.
let motionTracker;
let audioEngine;
let pipo;
let sceneBuffer;

let hasStarted = false;             // Indica si ya se puede ejecutar la experiencia principal.
let introScreen = 'home';           // Pantalla visible: home, about o warning.
let imgL;
let imgD;
let tA;
let tB;
let lastGen = [-1, -1];
let t = 0;
let tp = 0;
let mv = 0;
let As = 0;
let moved = false;

// Control del mensaje que aparece cuando Pipo y el entorno se sobreestimulan.
let overloadMessageStart = -1;
let overloadMessageAlpha = 0;

function preload() {
  // Las ilustraciones clara y oscura de Pipo están guardadas dentro del archivo.
  // Así no hay que cargar archivos de imagen externos para ejecutar el sketch.
  imgL = loadImage('data:image/png;base64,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');
  imgD = loadImage('data:image/png;base64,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');
}


// -----------------------------------------------------------------------------
// 7. PREPARACIÓN INICIAL DEL SKETCH
// -----------------------------------------------------------------------------
function setup() {
  // Carga Fredoka, la tipografía redondeada usada en las pantallas de Pipo.
  const fontLink = document.createElement('link');
  fontLink.rel = 'stylesheet';
  fontLink.href = 'https://fonts.googleapis.com/css2?family=Fredoka:wght@400;500;600;700&display=swap';
  document.head.appendChild(fontLink);

  // Crea el lienzo y los gráficos auxiliares.
  createCanvas(windowWidth, windowHeight);
  pixelDensity(1);
  frameRate(60);

  sceneBuffer = createGraphics(width, height);
  sceneBuffer.pixelDensity(1);

  // Dos superficies pequeñas almacenan los patrones de color del fondo.
  tA = createGraphics(180, 180);
  tB = createGraphics(180, 180);
  [tA, tB].forEach((graphics) => {
    graphics.pixelDensity(1);
    graphics.colorMode(HSB, 360, 100, 100, 1);
  });

  // Instancia los sistemas principales.
  motionTracker = new MotionTracker();
  audioEngine = new AudioEngine();
  pipo = new PipoCharacter();

  // Este indicador se usa para que Pipo sepa si el mouse ya se ha movido.
  addEventListener('mousemove', () => moved = true);
}


// -----------------------------------------------------------------------------
// 8. PANTALLAS INICIALES: PORTADA, SOBRE EL PROYECTO Y ADVERTENCIA
// -----------------------------------------------------------------------------

// 8.1. Dibuja la cara de Pipo para la portada y la sección informativa.
// Se cubren las pupilas originales y se dibujan de nuevo completas para moverlas.
function drawPipoIntro(x, y, w, h) {
  image(imgL, x, y, w, h, 0, 0, 440, 420);

  const scale = w / 440;
  const eyes = [
    { x: x + 126 * scale, y: y + 269 * scale },
    { x: x + 310 * scale, y: y + 269 * scale }
  ];

  eyes.forEach((eye) => {
    // Primero se tapa el ojo que viene en la ilustración original.
    noStroke();
    fill(255);
    ellipse(eye.x, eye.y, 100 * scale, 168 * scale);

    // Se vuelve a dibujar el borde del ojo.
    noFill();
    stroke(0);
    strokeWeight(5 * scale);
    ellipse(eye.x, eye.y, 100 * scale, 168 * scale);

    // La pupila completa se desplaza en dirección al cursor.
    const pupilX = constrain((mouseX - eye.x) * 0.075, -12 * scale, 12 * scale);
    const pupilY = constrain((mouseY - eye.y) * 0.075, -11 * scale, 11 * scale);
    noStroke();
    fill(0);
    ellipse(eye.x + pupilX, eye.y + pupilY, 66 * scale, 126 * scale);
  });
}


// 8.2. Dibuja la pantalla que corresponda al estado de introScreen.
function drawIntro() {
  background(255);
  textFont('Fredoka');
  fill(0);
  noStroke();
  textStyle(BOLD);

  // PANTALLA 2: información resumida del proyecto.
  if (introScreen === 'about') {
    textAlign(CENTER, CENTER);
    textSize(min(80, width * 0.065));
    text('PIPO', width / 2, height * 0.1);

    const faceW = min(width * 0.37, height * 0.62);
    const faceH = faceW * (420 / 440);
    drawPipoIntro(width * 0.07, height * 0.25, faceW, faceH);

    const textX = width * 0.53;
    const textW = width * 0.39;
    fill(0);
    textAlign(LEFT, TOP);
    textSize(min(30, width * 0.035));
    text('SOBRE PIPO', textX, height * 0.22);

    textStyle(NORMAL);
    textSize(min(17, width * 0.018));
    textLeading(min(25, height * 0.032));

    const description =
      'PIPO es una experiencia interactiva que explora la relación entre movimiento, estimulación y autorregulación en la infancia. A través de un personaje que responde a los movimientos del usuario, la experiencia muestra cómo una interacción tranquila puede transformarse progresivamente en una acumulación de estímulos visuales y sonoros.\n\n' +
      'La propuesta invita a experimentar la relación entre movimiento, intensidad y pausa, y a cuestionar las dinámicas digitales que buscan captar y mantener la atención.';

    text(description, textX, height * 0.32, textW, height * 0.43);

    textStyle(BOLD);
    textSize(16);
    textAlign(LEFT, CENTER);
    text('← VOLVER', textX, height * 0.87);
    return;
  }

  // PANTALLA 3: advertencia previa a la experiencia.
  if (introScreen === 'warning') {
    textAlign(CENTER, CENTER);
    textSize(min(50, width * 0.065));
    text('PIPO', width / 2, height * 0.075);

    // Dimensiones y posición del recuadro, adaptadas al tamaño de la ventana.
    const panelW = min(width * 0.68, 780);
    const panelH = min(height * 0.66, 540);
    const panelX = (width - panelW) / 2;
    const panelY = height * 0.16;

    noFill();
    stroke(0);
    strokeWeight(2);
    rect(panelX, panelY, panelW, panelH, 3);

    // Área de texto interior: todos los mensajes quedan centrados dentro del recuadro.
    // En p5.js, cuando text() recibe ancho y alto, x e y son la esquina del cuadro.
    const innerX = panelX + panelW * 0.08;
    const innerW = panelW * 0.84;

    noStroke();
    fill(0);
    textStyle(BOLD);
    textSize(min(27, width * 0.04));
    text('Pipo se mueve contigo.', width / 2, panelY + panelH * 0.15);

    textSize(min(20, width * 0.027));
    text(
      'Usa el mouse o usa la pantalla táctil del celular para interactuar con él.',
      innerX,
      panelY + panelH * 0.34,
      innerW,
      64
    );

    // Señal de advertencia roja, con el signo de exclamación en blanco.
    const iconY = panelY + panelH * 0.55;
    fill(220, 35, 45);
    triangle(width / 2, iconY - 34, width / 2 - 39, iconY + 32, width / 2 + 39, iconY + 32);
    fill(255);
    textSize(38);
    text('!', width / 2, iconY + 5);

    // El segundo aviso también se limita al área interior del panel.
    fill(0);
    textSize(min(19, width * 0.026));
    text(
      'La experiencia incluye luces, movimiento y sonidos que pueden cambiar de intensidad.',
      innerX,
      panelY + panelH * 0.81,
      innerW,
      72
    );

    // Botón CONTINUAR, separado del recuadro de advertencia.
    const buttonY = height * 0.93;
    const buttonW = min(width * 0.26, 290);
    const buttonH = min(height * 0.075, 60);

    rectMode(CENTER);
    stroke(0);
    strokeWeight(2);
    fill(255);
    rect(width / 2, buttonY, buttonW, buttonH, 3);

    noStroke();
    fill(0);
    textSize(min(21, width * 0.03));
    text('CONTINUAR', width / 2, buttonY);
    rectMode(CORNER);
    return;
  }

  // PANTALLA 1: portada. La instrucción queda centrada encima de Pipo.
  textAlign(CENTER, CENTER);
  textSize(min(100, width * 0.085, height * 0.14));
  text('PIPO', width / 2, height * 0.115);

  textStyle(BOLD);
  textSize(min(70, width * 0.022));

  // El cuadro de texto empieza al 6% del ancho y ocupa el 88% de la pantalla.
  // Esto centra el texto en la ventana en vez de arrancarlo desde el centro.
  text(
    'Haz click en cualquier parte para iniciar la experiencia sonora y visual',
    width * 0.06,
    height * 0.285,
    width * 0.88,
    40
  );

  const faceW = min(width * 0.49, height * 0.79);
  const faceH = faceW * (420 / 440);
  const faceX = (width - faceW) / 2;
  const faceY = height * 0.36;
  drawPipoIntro(faceX, faceY, faceW, faceH);

  textAlign(RIGHT, CENTER);
  textSize(min(18, width * 0.025));
  text('SOBRE EL PROYECTO', width * 0.96, height * 0.94);
}


// -----------------------------------------------------------------------------
// 9. MENSAJES CUANDO LA EXPERIENCIA SE SOBRECARGA
// -----------------------------------------------------------------------------
// Cuando la alteración es alta aparece «¿Todo bien?». Dos segundos después
// cambia a «Vas demasiado rápido». Al detener el cursor, el texto se desvanece.
function drawOverloadMessage(dt, alteration) {
  const fastMovement = motionTracker.speed > 110;

  // El mensaje comienza cuando coinciden sobreestimulación y movimiento rápido.
  if (alteration > 0.68 && fastMovement && overloadMessageStart < 0) {
    overloadMessageStart = t;
  }

  if (overloadMessageStart < 0) return;

  // La velocidad suavizada determina si el cursor sigue en movimiento.
  const pointerStillMoving = motionTracker.speed > 42;
  const targetAlpha = pointerStillMoving ? 1 : 0;
  overloadMessageAlpha += (targetAlpha - overloadMessageAlpha) * (1 - Math.exp(-dt * 5));

  // Cuando ya es casi transparente y el mouse está quieto, se reinicia el mensaje.
  if (overloadMessageAlpha < 0.015 && !pointerStillMoving) {
    overloadMessageAlpha = 0;
    overloadMessageStart = -1;
    return;
  }

  if (overloadMessageAlpha <= 0.01) return;

  const elapsed = t - overloadMessageStart;
  const message = elapsed < 2 ? '¿Todo bien?' : 'Vas demasiado rápido';

  // Dibuja el mensaje con opacidad variable para que pueda desvanecerse.
  push();
  drawingContext.save();
  drawingContext.globalAlpha = overloadMessageAlpha;
  textFont('Fredoka');
  textStyle(BOLD);
  textAlign(CENTER, CENTER);
  textSize(min(42, width * 0.055));
  stroke(0);
  strokeWeight(5);
  fill(255);
  text(message, width / 2, height * 0.12);
  drawingContext.restore();
  pop();
}


// -----------------------------------------------------------------------------
// 10. BUCLE PRINCIPAL DE LA EXPERIENCIA
// -----------------------------------------------------------------------------
function draw() {
  const dt = min(deltaTime / 1000, 0.05) || 0.016;

  // Mientras no se haya pulsado CONTINUAR, solo se dibuja la pantalla inicial.
  if (!hasStarted) {
    drawIntro();
    return;
  }

  // 10.1. Actualiza el tiempo interno y mide el movimiento del cursor.
  t += dt;
  tp += dt / (3 - 1.9 * As);
  mv += dt * (1 + 7 * As);
  motionTracker.update(mouseX, mouseY);

  // As suaviza el cambio para evitar saltos entre calma y sobreestimulación.
  As += (motionTracker.alteration - As) * (1 - Math.exp(-dt * 3));
  const alteration = As;

  // 10.2. Actualiza a Pipo y el motor de audio.
  pipo.update(
    moved ? mouseX : width / 2,
    moved ? mouseY : height * 0.3,
    alteration,
    motionTracker,
    audioEngine,
    dt,
    t
  );
  audioEngine.update(alteration, motionTracker.speed);

  // 10.3. Dibuja el fondo y el cuerpo de Pipo en una capa auxiliar.
  const context = drawingContext;
  const hue = (t * 14 + 200) % 360;
  drawBackground(context, alteration, t);
  pipo.drawBody(sceneBuffer, alteration, t);

  // 10.4. Aplica brillo y cambios de color al cuerpo.
  context.shadowBlur = 14 + 90 * alteration;
  context.shadowColor = `hsla(${hue},95%,60%,${0.15 + alteration * 0.5})`;
  context.filter = `hue-rotate(${(t * 60 * alteration) % 360}deg) saturate(${1 + 1.8 * alteration})`;
  context.drawImage(sceneBuffer.elt, 0, 0);
  context.shadowBlur = 0;
  context.filter = 'none';

  // 10.5. En niveles altos aparecen duplicaciones y desplazamientos de la imagen.
  if (alteration > 0.25) {
    context.globalCompositeOperation = 'lighter';
    const intensity = sstep((alteration - 0.25) * 1.4) * 0.6;

    for (let k = 1; k <= 3; k++) {
      const radius = alteration * (18 + k * 14);
      const wave = mv * (1.5 + k * 0.4);
      context.filter = `hue-rotate(${(t * 90 + k * 100) % 360}deg) saturate(3)`;
      context.globalAlpha = intensity / k;
      context.save();
      context.translate(width / 2, height);
      context.scale(
        1 + 0.04 * k * alteration * Math.sin(wave),
        1 + 0.03 * k * alteration * Math.cos(wave)
      );
      context.rotate(Math.sin(wave * 0.7) * 0.05 * alteration * k);
      context.translate(-width / 2, -height);
      context.drawImage(
        sceneBuffer.elt,
        Math.sin(wave * 2) * radius,
        Math.cos(wave * 1.6) * radius * 0.5
      );
      context.restore();
    }

    if (alteration > 0.7) {
      context.filter = 'hue-rotate(180deg) saturate(3)';
      context.globalAlpha = (alteration - 0.7) * 1.2;
      context.save();
      context.translate(width, 0);
      context.scale(-1, 1);
      context.drawImage(sceneBuffer.elt, 0, 0);
      context.restore();
    }

    context.filter = 'none';
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-over';
  }

  // 10.6. Añade partículas, anillos y el mensaje de sobreestimulación.
  pipo.drawFx(context, alteration, t, dt);
  drawOverloadMessage(dt, alteration);
}


// -----------------------------------------------------------------------------
// 11. CONTROLES DEL USUARIO Y AJUSTE DE VENTANA
// -----------------------------------------------------------------------------
function mousePressed() {
  // Los clics dejan de controlar la introducción una vez iniciada la experiencia.
  if (hasStarted) return;

  // Desde la portada: el enlace abre «Sobre el proyecto»; cualquier otro clic
  // lleva a la pantalla de advertencia.
  if (introScreen === 'home') {
    if (mouseX > width * 0.62 && mouseY > height * 0.86) {
      introScreen = 'about';
      return;
    }
    introScreen = 'warning';
    return;
  }

  // Desde «Sobre el proyecto», el área inferior permite volver a la portada.
  if (introScreen === 'about') {
    if (mouseX > width * 0.48 && mouseY > height * 0.8) {
      introScreen = 'home';
    }
    return;
  }

  // La experiencia solo comienza al pulsar el botón CONTINUAR.
  if (introScreen === 'warning') {
    const buttonW = min(width * 0.26, 290);
    const buttonH = min(height * 0.075, 60);
    const buttonY = height * 0.93;

    if (
      mouseX > width / 2 - buttonW / 2 &&
      mouseX < width / 2 + buttonW / 2 &&
      mouseY > buttonY - buttonH / 2 &&
      mouseY < buttonY + buttonH / 2
    ) {
      hasStarted = true;
      audioEngine.init();
      moved = true;
    }
  }
}

// Tecla M: silencia o reactiva el sonido.
function keyPressed() {
  if (key === 'm' || key === 'M') {
    audioEngine.toggleMute();
  }
}

// Si cambia el tamaño de la ventana, ajusta el lienzo y vuelve a construir a Pipo.
function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  sceneBuffer.resizeCanvas(windowWidth, windowHeight);
  pipo.build();
}
