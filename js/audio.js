const MAX_VOICES_DESKTOP = 16;
const MAX_VOICES_MOBILE = 10;
const UNIT_METERS = 8;
const SOUND_SPEED = 343 / UNIT_METERS;

export function createSpatialAudio({ camera, isMobile }) {
  const maxVoices = isMobile ? MAX_VOICES_MOBILE : MAX_VOICES_DESKTOP;
  let ctx = null;
  let master = null;
  let compressor = null;
  let windGain = null;
  let windFilter = null;
  let enabled = false;
  let voices = [];
  let noiseBuf = null;
  const tmpFwd = { x: 0, y: 0, z: -1 };
  const tmpUp = { x: 0, y: 1, z: 0 };

  function ensure() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    }
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = 0.9;
    compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 12;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.18;
    master.connect(compressor);
    compressor.connect(ctx.destination);

    const listener = ctx.listener;
    if (listener.forwardX) {
      listener.forwardX.value = 0;
      listener.forwardY.value = 0;
      listener.forwardZ.value = -1;
      listener.upX.value = 0;
      listener.upY.value = 1;
      listener.upZ.value = 0;
    } else {
      listener.setOrientation(0, 0, -1, 0, 1, 0);
    }

    noiseBuf = makeNoise(1.2);
    startWind();
    for (let i = 0; i < maxVoices; i++) voices.push(makeVoice());
    return ctx;
  }

  function makeNoise(seconds) {
    const n = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < n; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  function makeVoice() {
    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 3.2;
    panner.maxDistance = 90;
    panner.rolloffFactor = 1.15;
    panner.coneInnerAngle = 360;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 12000;
    const gain = ctx.createGain();
    gain.gain.value = 1;
    panner.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    return { panner, filter, gain, busyUntil: 0, nodes: [] };
  }

  function setPannerPos(panner, pos) {
    if (panner.positionX) {
      panner.positionX.value = pos.x;
      panner.positionY.value = pos.y;
      panner.positionZ.value = pos.z;
    } else {
      panner.setPosition(pos.x, pos.y, pos.z);
    }
  }

  function acquire() {
    const now = ctx.currentTime;
    let slot = voices.find((v) => v.busyUntil <= now);
    if (!slot) {
      slot = voices[0];
      for (const v of voices) if (v.busyUntil < slot.busyUntil) slot = v;
      stopVoice(slot);
    }
    return slot;
  }

  function stopVoice(voice) {
    for (const n of voice.nodes) {
      try { n.stop(); } catch (_) {}
      try { n.disconnect(); } catch (_) {}
    }
    voice.nodes = [];
    voice.busyUntil = 0;
    voice.follow = null;
  }

  function airCutoff(dist) {
    return Math.max(480, 14000 / (1 + dist * 0.085));
  }

  function startWind() {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 420;
    windFilter.Q.value = 0.7;
    windGain = ctx.createGain();
    windGain.gain.value = 0.0001;
    src.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(master);
    src.start();
  }

  function duckIfClose(dist) {
    if (!compressor || dist > 7) return;
    const now = ctx.currentTime;
    compressor.threshold.cancelScheduledValues(now);
    compressor.threshold.setValueAtTime(-26, now);
    compressor.threshold.linearRampToValueAtTime(-18, now + 0.35);
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(0.62, now);
    master.gain.linearRampToValueAtTime(0.9, now + 0.28);
  }

  function playBurstSound(pos, kind, scale = 1) {
    if (!enabled) return;
    ensure();
    const dist = camera.position.distanceTo(pos);
    const delay = dist / SOUND_SPEED;
    const t0 = ctx.currentTime + delay;
    const voice = acquire();
    setPannerPos(voice.panner, pos);
    voice.filter.frequency.setValueAtTime(airCutoff(dist), t0);
    voice.busyUntil = t0 + 1.1;
    duckIfClose(dist);

    const peak = Math.min(0.34, 0.2 * scale);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(kind === 'willow' ? 64 : 82, t0);
    osc.frequency.exponentialRampToValueAtTime(30, t0 + 0.42);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t0);
    og.gain.exponentialRampToValueAtTime(peak, t0 + 0.018);
    og.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.52);
    osc.connect(og);
    og.connect(voice.panner);
    osc.start(t0);
    osc.stop(t0 + 0.55);

    const boom = ctx.createBufferSource();
    boom.buffer = noiseBuf;
    const bf = ctx.createBiquadFilter();
    bf.type = 'lowpass';
    bf.frequency.setValueAtTime(kind === 'willow' ? 280 : 460, t0);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.0001, t0);
    bg.gain.exponentialRampToValueAtTime(peak * 0.85, t0 + 0.012);
    bg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.46);
    boom.connect(bf);
    bf.connect(bg);
    bg.connect(voice.panner);
    boom.start(t0);
    boom.stop(t0 + 0.5);

    voice.nodes.push(osc, boom);

    if (kind === 'willow' || kind === 'kamuro') {
      const hiss = ctx.createBufferSource();
      hiss.buffer = noiseBuf;
      hiss.loop = true;
      const hf = ctx.createBiquadFilter();
      hf.type = 'bandpass';
      hf.frequency.value = 2400;
      hf.Q.value = 0.8;
      const hg = ctx.createGain();
      hg.gain.setValueAtTime(0.0001, t0 + 0.04);
      hg.gain.exponentialRampToValueAtTime(0.07 * scale, t0 + 0.12);
      hg.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.6);
      hiss.connect(hf);
      hf.connect(hg);
      hg.connect(voice.panner);
      hiss.start(t0);
      hiss.stop(t0 + 1.65);
      voice.nodes.push(hiss);
      voice.busyUntil = t0 + 1.7;
    }

    if (kind === 'strobe' || kind === 'glitter' || kind === 'dragon' || kind === 'crackle') {
      const sizzle = ctx.createBufferSource();
      sizzle.buffer = noiseBuf;
      const sf = ctx.createBiquadFilter();
      sf.type = 'highpass';
      sf.frequency.value = 1800;
      const sg = ctx.createGain();
      const dur = kind === 'crackle' ? 0.09 : 0.55;
      sg.gain.setValueAtTime(0.0001, t0 + 0.03);
      sg.gain.exponentialRampToValueAtTime(0.06 * scale, t0 + 0.06);
      sg.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      sizzle.connect(sf);
      sf.connect(sg);
      sg.connect(voice.panner);
      sizzle.start(t0);
      sizzle.stop(t0 + dur + 0.02);
      voice.nodes.push(sizzle);
      voice.busyUntil = Math.max(voice.busyUntil, t0 + dur + 0.05);
    }
  }

  function startWhistle(rocket) {
    if (!enabled) return null;
    ensure();
    const voice = acquire();
    const t0 = ctx.currentTime;
    setPannerPos(voice.panner, rocket.pos);
    voice.filter.frequency.value = 9000;
    voice.follow = rocket;
    voice.busyUntil = t0 + 4;

    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 980;
    bp.Q.value = 4.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.055, t0 + 0.08);
    src.connect(bp);
    bp.connect(g);
    g.connect(voice.panner);
    src.start(t0);

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(620, t0);
    osc.frequency.linearRampToValueAtTime(1180, t0 + 1.6);
    const og = ctx.createGain();
    og.gain.value = 0.012;
    osc.connect(og);
    og.connect(voice.panner);
    osc.start(t0);

    voice.nodes.push(src, osc);
    voice.whistleGain = g;
    rocket.audio = voice;
    return voice;
  }

  function stopWhistle(rocket) {
    if (!rocket?.audio || !ctx) return;
    const voice = rocket.audio;
    const now = ctx.currentTime;
    if (voice.whistleGain) {
      voice.whistleGain.gain.cancelScheduledValues(now);
      voice.whistleGain.gain.setTargetAtTime(0.0001, now, 0.04);
    }
    voice.busyUntil = now + 0.12;
    voice.follow = null;
    rocket.audio = null;
    setTimeout(() => {
      if (voice.busyUntil <= (ctx?.currentTime || 0) + 0.01) stopVoice(voice);
    }, 160);
  }

  function update(speed) {
    if (!ctx || !enabled) return;
    const listener = ctx.listener;
    const e = camera.matrixWorld.elements;
    tmpFwd.x = -e[8]; tmpFwd.y = -e[9]; tmpFwd.z = -e[10];
    tmpUp.x = e[4]; tmpUp.y = e[5]; tmpUp.z = e[6];
    if (listener.positionX) {
      listener.positionX.value = camera.position.x;
      listener.positionY.value = camera.position.y;
      listener.positionZ.value = camera.position.z;
      listener.forwardX.value = tmpFwd.x;
      listener.forwardY.value = tmpFwd.y;
      listener.forwardZ.value = tmpFwd.z;
      listener.upX.value = tmpUp.x;
      listener.upY.value = tmpUp.y;
      listener.upZ.value = tmpUp.z;
    } else {
      listener.setPosition(camera.position.x, camera.position.y, camera.position.z);
      listener.setOrientation(tmpFwd.x, tmpFwd.y, tmpFwd.z, tmpUp.x, tmpUp.y, tmpUp.z);
    }

    for (const v of voices) {
      if (v.follow) {
        setPannerPos(v.panner, v.follow.pos);
        const dist = camera.position.distanceTo(v.follow.pos);
        v.filter.frequency.setTargetAtTime(airCutoff(dist), ctx.currentTime, 0.05);
      }
    }

    if (windGain) {
      const rush = Math.min(0.045, Math.max(0.004, speed * 0.0038));
      windGain.gain.setTargetAtTime(rush, ctx.currentTime, 0.12);
      windFilter.frequency.setTargetAtTime(320 + speed * 28, ctx.currentTime, 0.15);
    }
  }

  return {
    ensure,
    setEnabled(on) {
      enabled = !!on;
      if (enabled) ensure();
      if (master) master.gain.setTargetAtTime(enabled ? 0.9 : 0.0001, ctx.currentTime, 0.03);
      if (windGain && !enabled) windGain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.05);
    },
    isEnabled: () => enabled,
    playLaunch(pos) {
      playBurstSound(pos, 'launch', 0.35);
    },
    playBoom(pos, scale, kind) {
      playBurstSound(pos, kind || 'peony', scale);
    },
    playCrackle(pos) {
      playBurstSound(pos, 'crackle', 0.45);
    },
    startWhistle,
    stopWhistle,
    update,
  };
}
