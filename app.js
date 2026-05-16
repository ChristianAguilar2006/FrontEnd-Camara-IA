/**
 * CamIA — Detección de obstáculos con cámara (prototipo móvil)
 * Usa COCO-SSD (TensorFlow.js) para detectar objetos en tiempo real
 */

(function () {
  'use strict';

  // Objetos relevantes como obstáculos para movilidad
  const OBSTACLE_CLASSES = new Set([
    'person', 'bicycle', 'car', 'motorcycle', 'bus', 'train', 'truck',
    'fire hydrant', 'stop sign', 'parking meter', 'bench', 'bird', 'cat', 'dog',
    'backpack', 'umbrella', 'handbag', 'suitcase', 'bottle', 'wine glass', 'cup',
    'chair', 'couch', 'potted plant', 'bed', 'dining table', 'toilet', 'tv',
    'laptop', 'mouse', 'remote', 'keyboard', 'cell phone', 'microwave', 'oven',
    'toaster', 'sink', 'refrigerator', 'book', 'clock', 'vase', 'scissors',
    'teddy bear', 'hair drier', 'toothbrush', 'skateboard', 'sports ball',
    'kite', 'baseball bat', 'baseball glove', 'skis', 'snowboard', 'surfboard',
    'tennis racket', 'frisbee', 'skateboard', 'suitcase', 'traffic light',
    'boat', 'airplane', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra',
    'giraffe', 'orange', 'banana', 'apple', 'sandwich', 'orange', 'broccoli',
    'carrot', 'hot dog', 'pizza', 'donut', 'cake'
  ]);

  const CLASS_ES = {
    person: 'Persona',
    bicycle: 'Bicicleta',
    car: 'Coche',
    motorcycle: 'Moto',
    bus: 'Autobús',
    train: 'Tren',
    truck: 'Camión',
    'fire hydrant': 'Hidrante',
    'stop sign': 'Señal de stop',
    bench: 'Banco',
    chair: 'Silla',
    couch: 'Sofá',
    'potted plant': 'Planta',
    bed: 'Cama',
    'dining table': 'Mesa',
    toilet: 'Inodoro',
    tv: 'Televisión',
    bottle: 'Botella',
    cup: 'Vaso',
    backpack: 'Mochila',
    handbag: 'Bolso',
    suitcase: 'Maleta',
    dog: 'Perro',
    cat: 'Gato',
    'traffic light': 'Semáforo',
    'parking meter': 'Parquímetro',
    umbrella: 'Paraguas',
    skateboard: 'Monopatín',
    'sports ball': 'Pelota',
    refrigerator: 'Nevera',
    oven: 'Horno',
    sink: 'Fregadero',
    book: 'Libro',
    clock: 'Reloj',
    vase: 'Jarrón',
    motorcycle: 'Moto',
    boat: 'Barco',
    airplane: 'Avión',
    horse: 'Caballo',
    default: 'Obstáculo'
  };

  const ZONE_LABELS = { left: 'izquierda', center: 'centro', right: 'derecha' };

  // Estado
  const state = {
    model: null,
    stream: null,
    scanning: true,
    voice: true,
    vibrate: true,
    showBoxes: true,
    sensitivity: 0.6,
    distanceThreshold: 45,
    lastSpeech: 0,
    lastVibrate: 0,
    rafId: null,
    detecting: false
  };

  // DOM
  const $ = (sel) => document.querySelector(sel);
  const screenWelcome = $('#screen-welcome');
  const screenCamera = $('#screen-camera');
  const video = $('#video');
  const overlay = $('#overlay');
  const ctx = overlay.getContext('2d');
  const btnStart = $('#btn-start');
  const btnBack = $('#btn-back');
  const btnSettings = $('#btn-settings');
  const btnCloseSettings = $('#btn-close-settings');
  const btnVoice = $('#btn-voice');
  const btnScan = $('#btn-scan');
  const btnVibrate = $('#btn-vibrate');
  const statusDot = $('#status-dot');
  const statusText = $('#status-text');
  const distanceBanner = $('#distance-banner');
  const distanceLabel = $('#distance-label');
  const distanceDetail = $('#distance-detail');
  const obstacleList = $('#obstacle-list');
  const zoneLeft = $('#zone-left');
  const zoneCenter = $('#zone-center');
  const zoneRight = $('#zone-right');
  const panelSettings = $('#panel-settings');
  const settingsBackdrop = $('#settings-backdrop');
  const toast = $('#toast');

  const settingSensitivity = $('#setting-sensitivity');
  const settingDistance = $('#setting-distance');
  const settingVoice = $('#setting-voice');
  const settingVibrate = $('#setting-vibrate');
  const settingBoxes = $('#setting-boxes');
  const settingContrast = $('#setting-contrast');

  // --- Utilidades ---

  function translateClass(cls) {
    return CLASS_ES[cls] || CLASS_ES.default;
  }

  function showToast(msg, duration = 4000) {
    toast.textContent = msg;
    toast.hidden = false;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => { toast.hidden = true; }, duration);
  }

  function speak(text) {
    if (!state.voice || !window.speechSynthesis) return;
    const now = Date.now();
    if (now - state.lastSpeech < 2500) return;
    state.lastSpeech = now;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'es-ES';
    u.rate = 1.05;
    u.pitch = 1;
    window.speechSynthesis.speak(u);
  }

  function vibratePattern(level) {
    if (!state.vibrate || !navigator.vibrate) return;
    const now = Date.now();
    if (now - state.lastVibrate < 800) return;
    state.lastVibrate = now;
    if (level === 'danger') navigator.vibrate([200, 100, 200, 100, 300]);
    else if (level === 'warn') navigator.vibrate([150, 80, 150]);
    else navigator.vibrate(80);
  }

  function getZone(cx, width) {
    const ratio = cx / width;
    if (ratio < 0.33) return 'left';
    if (ratio > 0.66) return 'right';
    return 'center';
  }

  function estimateDistance(areaRatio) {
    if (areaRatio > 0.35) return { level: 'cerca', label: 'Muy cerca', meters: '~0.5 m', score: 3 };
    if (areaRatio > 0.15) return { level: 'media', label: 'Cerca', meters: '~1-2 m', score: 2 };
    if (areaRatio > 0.04) return { level: 'lejos', label: 'A distancia', meters: '~3+ m', score: 1 };
    return { level: 'lejos', label: 'Lejos', meters: '~4+ m', score: 0 };
  }

  function setZoneAlert(zoneEl, level) {
    zoneEl.classList.remove('zone--alert', 'zone--warn');
    if (level === 'danger') zoneEl.classList.add('zone--alert');
    else if (level === 'warn') zoneEl.classList.add('zone--warn');
  }

  function showScreen(name) {
    if (name === 'camera') {
      screenWelcome.classList.remove('screen--active');
      screenCamera.hidden = false;
      screenCamera.classList.add('screen--active');
    } else {
      screenCamera.classList.remove('screen--active');
      screenCamera.hidden = true;
      screenWelcome.classList.add('screen--active');
    }
  }

  function toggleBtn(btn, on) {
    btn.classList.toggle('btn--active', on);
    btn.setAttribute('aria-pressed', String(on));
  }

  // --- Cámara ---

  async function startCamera() {
    try {
      const constraints = {
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        }
      };
      state.stream = await navigator.mediaDevices.getUserMedia(constraints);
      video.srcObject = state.stream;
      await video.play();
      resizeCanvas();
      return true;
    } catch (err) {
      showToast('No se pudo acceder a la cámara. Revisa los permisos.');
      console.error(err);
      return false;
    }
  }

  function stopCamera() {
    if (state.rafId) cancelAnimationFrame(state.rafId);
    state.rafId = null;
    if (state.stream) {
      state.stream.getTracks().forEach((t) => t.stop());
      state.stream = null;
    }
    video.srcObject = null;
    window.speechSynthesis?.cancel();
  }

  function resizeCanvas() {
    overlay.width = video.videoWidth || window.innerWidth;
    overlay.height = video.videoHeight || window.innerHeight;
  }

  // --- Modelo IA ---

  async function loadModel() {
    statusText.textContent = 'Cargando IA…';
    statusDot.className = 'status-dot status-dot--loading';
    try {
      state.model = await cocoSsd.load({
        base: 'mobilenet_v2'
      });
      statusText.textContent = 'IA lista · Escaneando';
      statusDot.className = 'status-dot status-dot--ready';
      return true;
    } catch (err) {
      statusText.textContent = 'Error al cargar IA';
      showToast('Error cargando modelo. Comprueba tu conexión.');
      console.error(err);
      return false;
    }
  }

  // --- Detección ---

  function filterPredictions(predictions) {
    const minScore = 0.15 + (11 - state.sensitivity) * 0.03;
    return predictions.filter((p) => {
      const isObstacle = OBSTACLE_CLASSES.has(p.class) || p.score >= minScore + 0.1;
      return p.score >= minScore && isObstacle;
    });
  }

  function processDetections(predictions) {
    const w = overlay.width;
    const h = overlay.height;
    const frameArea = w * h;

    const zones = { left: 0, center: 0, right: 0 };
    const items = [];

    let maxScore = 0;
    let worst = null;

    predictions.forEach((p) => {
      const [x, y, bw, bh] = p.bbox;
      const cx = x + bw / 2;
      const areaRatio = (bw * bh) / frameArea;
      const dist = estimateDistance(areaRatio);
      const zone = getZone(cx, w);
      const totalScore = dist.score * p.score * (zone === 'center' ? 1.3 : 1);

      zones[zone] = Math.max(zones[zone], totalScore);

      items.push({
        class: p.class,
        label: translateClass(p.class),
        zone,
        dist,
        score: p.score,
        bbox: p.bbox
      });

      if (totalScore > maxScore) {
        maxScore = totalScore;
        worst = { ...items[items.length - 1], totalScore };
      }
    });

    items.sort((a, b) => b.dist.score - a.dist.score || b.score - a.score);

    return { items, zones, worst, predictions };
  }

  function updateUI(result) {
    const { items, zones, worst } = result;

    // Zonas visuales
    const zoneLevels = {
      left: zones.left >= 2 ? 'danger' : zones.left >= 1 ? 'warn' : null,
      center: zones.center >= 2 ? 'danger' : zones.center >= 1 ? 'warn' : null,
      right: zones.right >= 2 ? 'danger' : zones.right >= 1 ? 'warn' : null
    };
    setZoneAlert(zoneLeft, zoneLevels.left);
    setZoneAlert(zoneCenter, zoneLevels.center);
    setZoneAlert(zoneRight, zoneLevels.right);

    // Banner principal
    distanceBanner.classList.remove('distance-banner--safe', 'distance-banner--warn', 'distance-banner--danger');

    if (!worst || items.length === 0) {
      distanceBanner.classList.add('distance-banner--safe');
      distanceLabel.textContent = 'Camino despejado';
      distanceDetail.textContent = 'Sin obstáculos detectados';
      statusDot.className = 'status-dot status-dot--ready';
      statusText.textContent = 'Escaneando · OK';
    } else {
      const isClose = worst.dist.level === 'cerca';
      const isWarn = worst.dist.level === 'media';
      const bannerClass = isClose ? 'danger' : isWarn ? 'warn' : 'safe';
      distanceBanner.classList.add(`distance-banner--${bannerClass}`);

      const zoneName = ZONE_LABELS[worst.zone];
      distanceLabel.textContent = isClose
        ? `¡Cuidado! ${worst.label}`
        : `${worst.label} a la ${zoneName}`;
      distanceDetail.textContent = `${worst.label} · ${worst.dist.meters} · zona ${zoneName}`;

      statusDot.className = isClose ? 'status-dot status-dot--alert' : 'status-dot status-dot--ready';
      statusText.textContent = isClose ? '¡Peligro cercano!' : `Obstáculo · ${zoneName}`;

      if (isClose) {
        speak(`Atención. ${worst.label} muy cerca a tu ${zoneName}.`);
        vibratePattern('danger');
      } else if (isWarn) {
        speak(`${worst.label} a la ${zoneName}.`);
        vibratePattern('warn');
      }
    }

    // Lista de obstáculos
    if (items.length === 0) {
      obstacleList.innerHTML = '<li class="obstacle-list__empty">Sin obstáculos</li>';
    } else {
      obstacleList.innerHTML = items.slice(0, 6).map((it) => `
        <li class="obstacle-item">
          <span class="obstacle-item__dot obstacle-item__dot--${it.dist.level}"></span>
          <span class="obstacle-item__name">${it.label}</span>
          <span class="obstacle-item__meta">${it.dist.meters} · ${ZONE_LABELS[it.zone]}</span>
        </li>
      `).join('');
    }
  }

  function drawOverlay(predictions) {
    const w = overlay.width;
    const h = overlay.height;
    ctx.clearRect(0, 0, w, h);

    if (!state.showBoxes) return;

    predictions.forEach((p) => {
      const [x, y, bw, bh] = p.bbox;
      const areaRatio = (bw * bh) / (w * h);
      const dist = estimateDistance(areaRatio);
      const color = dist.level === 'cerca' ? '#ff4757' : dist.level === 'media' ? '#ffa502' : '#2ed573';

      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, bw, bh);

      const label = `${translateClass(p.class)} ${Math.round(p.score * 100)}%`;
      ctx.font = 'bold 14px sans-serif';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = color;
      ctx.fillRect(x, y - 22, tw + 10, 22);
      ctx.fillStyle = '#0a1628';
      ctx.fillText(label, x + 5, y - 6);
    });

    // Líneas guía de zonas
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.lineWidth = 1;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.moveTo(w / 3, 0);
    ctx.lineTo(w / 3, h);
    ctx.moveTo((2 * w) / 3, 0);
    ctx.lineTo((2 * w) / 3, h);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  async function detectLoop() {
    if (!state.model || !state.scanning) {
      state.rafId = requestAnimationFrame(detectLoop);
      return;
    }

    if (state.detecting || video.readyState < 2) {
      state.rafId = requestAnimationFrame(detectLoop);
      return;
    }

    state.detecting = true;
    try {
      const predictions = await state.model.detect(video);
      const filtered = filterPredictions(predictions);
      const result = processDetections(filtered);
      updateUI(result);
      drawOverlay(filtered);
    } catch (err) {
      console.warn('Detection frame error:', err);
    }
    state.detecting = false;
    state.rafId = requestAnimationFrame(detectLoop);
  }

  // --- Ajustes panel ---

  function openSettings() {
    panelSettings.hidden = false;
    panelSettings.setAttribute('aria-hidden', 'false');
    settingsBackdrop.hidden = false;
  }

  function closeSettings() {
    panelSettings.setAttribute('aria-hidden', 'true');
    setTimeout(() => { panelSettings.hidden = true; }, 300);
    settingsBackdrop.hidden = true;
  }

  function syncSettingsFromUI() {
    state.sensitivity = Number(settingSensitivity.value);
    state.distanceThreshold = Number(settingDistance.value);
    state.voice = settingVoice.checked;
    state.vibrate = settingVibrate.checked;
    state.showBoxes = settingBoxes.checked;
    document.body.classList.toggle('high-contrast', settingContrast.checked);
    toggleBtn(btnVoice, state.voice);
    toggleBtn(btnVibrate, state.vibrate);
  }

  // --- Eventos ---

  btnStart.addEventListener('click', async () => {
    btnStart.disabled = true;
    btnStart.textContent = 'Iniciando…';

    const camOk = await startCamera();
    if (!camOk) {
      btnStart.disabled = false;
      btnStart.textContent = 'Iniciar cámara';
      return;
    }

    showScreen('camera');
    const modelOk = await loadModel();
    if (modelOk) detectLoop();

    btnStart.disabled = false;
    btnStart.textContent = 'Iniciar cámara';
  });

  btnBack.addEventListener('click', () => {
    stopCamera();
    showScreen('welcome');
    ctx.clearRect(0, 0, overlay.width, overlay.height);
  });

  btnSettings.addEventListener('click', openSettings);
  btnCloseSettings.addEventListener('click', closeSettings);
  settingsBackdrop.addEventListener('click', closeSettings);

  btnVoice.addEventListener('click', () => {
    state.voice = !state.voice;
    settingVoice.checked = state.voice;
    toggleBtn(btnVoice, state.voice);
  });

  btnVibrate.addEventListener('click', () => {
    state.vibrate = !state.vibrate;
    settingVibrate.checked = state.vibrate;
    toggleBtn(btnVibrate, state.vibrate);
  });

  btnScan.addEventListener('click', () => {
    state.scanning = !state.scanning;
    toggleBtn(btnScan, state.scanning);
    statusText.textContent = state.scanning ? 'Escaneando' : 'Pausado';
  });

  [settingSensitivity, settingDistance, settingVoice, settingVibrate, settingBoxes, settingContrast]
    .forEach((el) => el.addEventListener('input', syncSettingsFromUI));

  window.addEventListener('resize', resizeCanvas);
  window.addEventListener('orientationchange', () => setTimeout(resizeCanvas, 300));

  // Bloquear gestos de zoom en iOS
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  syncSettingsFromUI();
})();
