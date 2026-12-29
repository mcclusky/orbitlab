import '@fontsource-variable/inter';
import './styles.css';
import {
  EARTH_ROTATION_RATE, OrbitalTelemetry, ParamKey, advanceTrueAnomaly,
  computeOrbitalTelemetry, formatPeriod,
} from './physics/orbitalMechanics';
import { GUIDED_LESSONS, GuidedLesson, ORBIT_PRESETS, PARAM_GUIDES } from './data/presetsAndLessons';
import { CameraMode, OrbitScene, SceneOverlayOptions } from './scene/OrbitScene';
import { disclosure, syncRangeSliderVars } from './ui/webPlatformEnhancements';

function warpSliderToMultiplier(sliderVal: number): number {
  const raw = Math.pow(5000, sliderVal / 100);
  if (raw < 10) return Math.round(raw);
  if (raw < 100) return Math.round(raw / 5) * 5;
  if (raw < 1000) return Math.round(raw / 25) * 25;
  return Math.round(raw / 100) * 100;
}

const byId = (id: string) => document.getElementById(id)!;
const input = (id: string) => byId(id) as HTMLInputElement;
function write(id: string, value: string) {
  const element = byId(id);
  if (element.textContent !== value) element.textContent = value;
}
const parameters: ParamKey[] = ['a', 'e', 'i', 'raan', 'argp', 'nu'];
const switches: Record<keyof SceneOverlayOptions, string> = {
  angles: 'opt-angles', planes: 'opt-planes', vectors: 'opt-vectors',
  groundTrack: 'opt-groundtrack', keplerSweeps: 'opt-kepler', speedColor: 'opt-speedcolor',
};
const overlayKeys = Object.keys(switches) as (keyof SceneOverlayOptions)[];

class OrbitApp {
  private preset = ORBIT_PRESETS.explorer;
  private elements = { ...this.preset.elements };
  private lesson: GuidedLesson | null = null;
  private isPlaying = true;
  private timeWarp = 1;
  private gmstRad = 0;
  private lastTimestamp = performance.now();
  private lastReadout = 0;
  private scrubbing = false;
  private overlays: SceneOverlayOptions = {
    angles: false, planes: false, vectors: false, groundTrack: false, keplerSweeps: false, speedColor: false,
  };
  private scene = new OrbitScene(byId('viewport'), this.elements);
  private dialog = byId('guide') as HTMLDialogElement;
  private setLayers = disclosure('layers-toggle');

  constructor() {
    this.bindPanel();
    this.bindElements();
    this.bindPlayback();
    this.loadOrbit();
    requestAnimationFrame(this.tick);
  }

  private bindPanel() {
    const app = byId('app');
    const togglePanels = byId('btn-toggle-panels');
    const setFocusMode = (enabled: boolean) => {
      app.classList.toggle('panels-hidden', enabled);
      togglePanels.setAttribute('aria-pressed', String(enabled));
      app.classList.remove('panel-open');
    };
    togglePanels.onclick = () => setFocusMode(!app.classList.contains('panels-hidden'));
    byId('btn-help').onclick = () => this.showGuide(undefined, true);
    byId('btn-toggle-ghost').onclick = () => {
      this.scene.setGhostOrbit(this.scene.hasGhostOrbit() ? null : this.elements);
      this.updatePin();
    };

    byId('open-controls').onclick = () => {
      app.classList.add('panel-open');
      byId('close-controls').focus({ preventScroll: true });
    };
    byId('close-controls').onclick = () => app.classList.remove('panel-open');
    byId('viewport').onpointerdown = () => {
      if (window.matchMedia('(max-width: 860px)').matches && !byId('panel-lessons').hidden) {
        this.selectTab(false);
      }
      app.classList.remove('panel-open');
    };
    byId('tab-lessons').onclick = () => this.selectTab(true);
    byId('tab-elements').onclick = byId('close-lessons').onclick = () => this.selectTab(false);
    byId('lesson-guide').onclick = () => this.showGuide();
    window.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || this.dialog.open) return;
      if (app.classList.contains('panels-hidden')) setFocusMode(false);
      else if (!byId('panel-lessons').hidden) this.selectTab(false);
      else if (!byId('guides').hidden) this.setLayers(false);
      else app.classList.remove('panel-open');
    });

    disclosure('preset-toggle', true);
    disclosure('telemetry');
    byId('layers-toggle').addEventListener('click', () => {
      if (!byId('guides').hidden) {
        const panel = byId('left-panel');
        const offset = byId('layers-toggle').offsetTop - panel.querySelector<HTMLElement>('.panel-heading')!.offsetHeight;
        panel.scrollTop = Math.max(0, offset);
      }
    });
    for (const preset of Object.values(ORBIT_PRESETS)) {
      const button = document.createElement('button');
      button.textContent = preset.shortLabel;
      button.title = preset.summary;
      button.dataset.preset = preset.id;
      button.onclick = () => {
        this.preset = preset;
        this.loadOrbit();
        byId('preset-toggle').focus();
      };
      byId('preset-list').append(button);
    }
    for (const lesson of GUIDED_LESSONS) {
      const button = document.createElement('button');
      button.innerHTML = `<small>${lesson.badge}</small>${lesson.title}`;
      button.onclick = () => {
        this.selectTab(false);
        this.loadOrbit(lesson);
        this.showGuide();
      };
      byId('lessons-list').append(button);
    }
    byId('btn-reset-elements').onclick = () => this.loadOrbit(this.lesson);
  }

  private selectTab(lessons: boolean) {
    byId('app').classList.remove('panels-hidden');
    byId('btn-toggle-panels').setAttribute('aria-pressed','false');
    byId('app').classList.toggle('panel-open', lessons);
    byId('panel-elements').hidden = lessons;
    byId('panel-lessons').hidden = !lessons;
    byId('tab-elements').setAttribute('aria-pressed', String(!lessons));
    byId('tab-lessons').setAttribute('aria-pressed', String(lessons));
    byId('left-panel').scrollTop = 0;
  }

  private bindElements() {
    for (const key of parameters) {
      const slider = input('slider-' + key);
      const row = slider.closest('.param-card')!;
      row.querySelector('button')!.onclick = () => this.showGuide(key);
      slider.onfocus = () => this.scene.setHighlightedParam(key);
      slider.onblur = () => this.scene.setHighlightedParam(null);
      slider.oninput = () => {
        this.elements[key] = slider.valueAsNumber;
        this.updatePresetLabel(true);
        this.updateSlider(key);
        if (key !== 'nu') this.scene.updateOrbitGeometry(this.elements);
        this.updateTelemetry(computeOrbitalTelemetry(this.elements));
      };
    }
    const sensor = input('opt-sensor');
    const fov = input('slider-fov');
    const syncSensor = () => {
      this.scene.sensor.fov = sensor.checked ? fov.valueAsNumber : 0;
      this.lastReadout = -Infinity;
      byId('sensor-settings').hidden = !sensor.checked;
      write('val-fov', fov.value + '°');
      syncRangeSliderVars(fov, fov.value + ' degrees');
    };
    sensor.onchange = syncSensor;
    fov.oninput = syncSensor;
    syncSensor();
    input('slider-nu').onpointerdown = () => { this.scrubbing = true; };
    const endScrub = () => {
      if (this.scrubbing && this.overlays.groundTrack) this.scene.rebuildGroundTrack(this.elements);
      this.scrubbing = false;
    };
    window.addEventListener('pointerup', endScrub);
    window.addEventListener('pointercancel', endScrub);
    for (const key of overlayKeys) {
      const checkbox = input(switches[key]);
      checkbox.onchange = () => {
        this.overlays[key] = checkbox.checked;
        this.scene.setOverlays(this.overlays, this.elements);
      };
    }
  }

  private bindPlayback() {
    const play = byId('btn-play-pause');
    play.onclick = () => {
      this.isPlaying = !this.isPlaying;
      play.classList.toggle('paused', !this.isPlaying);
      play.title = this.isPlaying ? 'Pause simulation' : 'Play simulation';
      play.setAttribute('aria-label', play.title);
    };
    window.addEventListener('keydown', event => {
      if (event.code === 'Space' && !event.repeat && !this.dialog.open &&
          (event.target === document.body || event.target instanceof HTMLCanvasElement)) {
        event.preventDefault();
        play.click();
      }
    });
    const warp = input('slider-warp');
    warp.oninput = () => this.setWarp(warp.valueAsNumber);
    disclosure('camera-toggle', true);
    for (const btn of document.querySelectorAll<HTMLButtonElement>('.cam-btn')) {
      btn.onclick = () => {
        this.setView(btn.dataset.cam as CameraMode);
        byId('camera-toggle').focus();
      };
    }
    byId('zoom-in').onclick = () => this.scene.zoom(.82);
    byId('zoom-out').onclick = () => this.scene.zoom(1.22);
    byId('recenter').onclick = () => this.setView('free');
  }

  private setView(mode: CameraMode) {
    this.scene.setCameraMode(mode, this.elements);
    byId('app').classList.toggle('following', mode === 'follow');
    for (const button of document.querySelectorAll<HTMLButtonElement>('.cam-btn')) {
      const active = button.dataset.cam === mode;
      button.setAttribute('aria-pressed', String(active));
      if (active) {
        write('view-name', button.textContent!);
        byId('camera-toggle').setAttribute('aria-label', 'Camera view, ' + button.textContent!);
      }
    }
  }

  private setWarp(value: number) {
    const slider = input('slider-warp');
    slider.value = String(value);
    this.timeWarp = warpSliderToMultiplier(value);
    write('val-warp', this.timeWarp.toLocaleString() + '×');
    syncRangeSliderVars(slider, this.timeWarp + ' times real speed');
  }

  private loadOrbit(lesson: GuidedLesson | null = null) {
    if (lesson || this.lesson) {
      for (const key of overlayKeys) {
        this.overlays[key] = lesson?.overlays[key] ?? false;
        input(switches[key]).checked = this.overlays[key];
      }
      this.scene.setGhostOrbit(lesson?.ghostElements ?? null);
    }
    byId('left-panel').scrollTop = 0;
    this.lesson = lesson;
    this.elements = { ...(lesson ?? this.preset).elements };
    this.scene.satelliteGroup.select(lesson?.spacecraft ?? this.preset.id);
    this.scene.setHighlightedParam(lesson?.focusParam ?? null);
    this.scene.setOverlays(this.overlays, this.elements);
    this.setLayers(false);
    this.setView(lesson?.camera ?? (byId('app').classList.contains('following') ? 'follow' : 'free'));
    this.setWarp(lesson?.warp ?? this.preset.recommendedWarp);
    for (const key of parameters) this.updateSlider(key);
    this.updatePresetLabel(false);
    this.updatePin();
    byId('lesson-guide').hidden = !lesson;
    this.updateTelemetry(computeOrbitalTelemetry(this.elements));
  }

  private updatePin() {
    const pinned = this.scene.hasGhostOrbit();
    byId('btn-toggle-ghost').setAttribute('aria-pressed', String(pinned));
    byId('btn-toggle-ghost').title = pinned ? 'Clear reference' : 'Pin a dashed reference orbit';
    write('ghost-btn-label', pinned ? 'Clear reference' : 'Pin reference');
    byId('btn-toggle-ghost').setAttribute('aria-label', pinned ? 'Clear reference' : 'Pin reference');
  }

  private updatePresetLabel(custom: boolean) {
    const title = this.lesson ? this.lesson.badge.split(' · ')[0] :
      custom ? 'Custom orbit' : this.preset.shortLabel.replace(/ \(.+\)$/, '');
    write('preset-name', title);
    byId('preset-toggle').setAttribute('aria-label', 'Orbit preset, ' + title);
    for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-preset]')) {
      btn.setAttribute('aria-pressed',String(!custom && !this.lesson && btn.dataset.preset === this.preset.id));
    }
  }

  private updateSlider(key: ParamKey) {
    const v = this.elements[key];
    const label = key === 'a' ? Math.round(v).toLocaleString() + ' km' :
      key === 'e' ? v.toFixed(3) : v.toFixed(1) + '°';
    const slider = input('slider-' + key);
    slider.value = String(v);
    write('val-' + key, label);
    syncRangeSliderVars(slider, label);
  }

  private updateTelemetry(tel: OrbitalTelemetry) {
    const km = (value: number) => Math.round(value).toLocaleString() + ' km';
    if (this.scene.sensor.fov) {
      const cap = this.scene.sensor.coverage;
      write('sensor-width', cap
        ? 'Footprint ' + km(cap.widthKm) + (cap.limited ? ' · Horizon limit' : ' across')
        : 'Below the surface');
    }
    write('tel-alt', km(tel.altitudeKm));
    write('tel-speed', tel.speedKmS.toFixed(2) + ' km/s');
    write('tel-period', formatPeriod(tel.periodSec));
    write('tel-energy', tel.specificEnergyMJKg.toFixed(1) + ' MJ/kg');
    write('tel-perigee', km(tel.perigeeAltKm));
    write('tel-apogee', km(tel.apogeeAltKm));
    write('tel-vapogee', tel.speedAtApogeeKmS.toFixed(2));
    write('tel-vperigee', tel.speedAtPerigeeKmS.toFixed(2));
    const span = tel.speedAtPerigeeKmS - tel.speedAtApogeeKmS;
    const pct = span > 0.005 ? ((tel.speedKmS - tel.speedAtApogeeKmS) / span) * 100 : 50;
    byId('speed-bar-marker').style.left = pct.toFixed(1) + '%';

    write('orbit-regime-badge', tel.isImpact ? 'Impact' : tel.isAtmosphericDecay ? 'Decay' : tel.regime);
    const alert = byId('orbit-alert');
    alert.hidden = !tel.isImpact && !tel.isAtmosphericDecay;
    if (!alert.hidden) {
      alert.classList.toggle('warning', !tel.isImpact);
      write('orbit-alert-text', tel.isImpact
        ? `Suborbital path · Perigee is ${km(-tel.perigeeAltKm)} inside Earth.`
        : `Low perigee (${km(tel.perigeeAltKm)}) · Atmospheric drag will rapidly decay this orbit.`);
    }
  }

  private showGuide(key?: ParamKey, help = false) {
    const lesson = key ? null : this.lesson;
    const guide = key && PARAM_GUIDES[key];
    byId('instructions').hidden = !help;
    write('explainer-tag', guide?.tag ?? lesson?.badge ?? 'Orbit preset');
    write('explainer-title', guide?.title ?? lesson?.title ?? this.preset.name);
    write('explainer-body', guide?.body ?? lesson?.summary ?? this.preset.summary);
    write('explainer-formula', guide?.formula ?? (lesson ? PARAM_GUIDES[lesson.focusParam].formula : ''));
    write('explainer-insight', guide?.insight(this.elements,computeOrbitalTelemetry(this.elements)) ?? lesson?.tryPrompt ?? '');
    this.dialog.showModal();
    this.dialog.scrollTop = 0;
  }

  private tick = (now: number) => {
    const dtReal = Math.min(.05, (now - this.lastTimestamp) / 1000);
    this.lastTimestamp = now;
    if (this.isPlaying && !this.scrubbing) {
      const dtSim = dtReal * this.timeWarp;
      this.gmstRad = (this.gmstRad + EARTH_ROTATION_RATE * dtSim) % (Math.PI * 2);
      this.elements.nu = advanceTrueAnomaly(this.elements, dtSim);
    }
    const tel = computeOrbitalTelemetry(this.elements);
    this.scene.updateSatelliteVisuals(this.elements, tel, this.gmstRad);
    if (now - this.lastReadout > 80) {
      this.updateSlider('nu');
      this.updateTelemetry(tel);
      this.lastReadout = now;
    }
    requestAnimationFrame(this.tick);
  };
}

new OrbitApp();
