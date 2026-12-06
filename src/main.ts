import { inject } from '@vercel/analytics';
import * as THREE from 'three';
import type { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import './style.css';
import { Bikes } from './actors/bikes';
import { Motorbikes } from './actors/motorbikes';
import { Scooters } from './actors/scooters';
import { Crowd } from './actors/crowd';
import { asset } from './core/assets';
import { Input } from './core/input';
import { readKeyboardLayout } from './core/keys';
import { onLoadProgress, track } from './core/loadProgress';
import { pickQuality } from './core/quality';
import { onSettings, settings } from './core/settings';
import { FlyCam } from './debug/flyCam';
import { CENTRAAL_START, GROTE_MARKT_START, Game } from './game/game';
import { Multiplayer, nameOffer, playerName, relayUrl, scatter } from './net/multiplayer';
import { Physics } from './physics/physics';
import { SettingsPanel } from './ui/settings';
import { TitleScreen } from './ui/titleScreen';
import { Breakables } from './world/breakables';
import { createBuildings } from './world/buildings';
import type { CityData, GraphData } from './world/cityData';
import { Environment } from './world/environment';
import { Weather } from './world/weather';
import { initialSky, liveWeather, useLiveWeather } from './world/daylight';
import { createGround } from './world/ground';
import { createLandmarks } from './world/landmarks';
import { operatorLogo } from './world/logoAtlas';
import { showOperatorLogo } from './actors/tramModel';
import { Districts, type District } from './world/districts';
import { createFacadeDetail } from './world/facadeDetail';
import { createMarkings } from './world/markings';
import { VIEW as PROP_VIEW, createProps } from './world/props';
import { Interiors } from './world/interiors';
import { TrafficSignals } from './world/signals';
import { Signs, chainFronts } from './world/signs';
import { loadTextures } from './world/textures';
import { clearTramTracks } from './world/trackClearance';
import { createTrees } from './world/trees';

if (import.meta.env.PROD && !navigator.webdriver) inject(); // not for our Playwright probes
const params = new URLSearchParams(location.search);
const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const loading = document.querySelector<HTMLDivElement>('#loading')!;
const stats = document.querySelector<HTMLDivElement>('#stats')!;
const showStats = params.has('stats') || params.has('fly');
const title = new TitleScreen(params.has('play') || params.has('fly') || (navigator.webdriver && !params.has('title')));
const relay = relayUrl(params);
if (relay) title.askName(nameOffer(params));
// Anything this module throws while loading, awaited or not, lands here instead of the bar just stopping.
const failLoad = () => title.fail('Something went wrong while loading Antwerp. Try again.');
addEventListener('error', failLoad);

const quality = pickQuality(params, settings.quality);
if (!params.has('fly')) void Physics.warmUp();
readKeyboardLayout();
const settingsPanel = new SettingsPanel(quality.level);
const withAo = quality.ao && !params.has('noao');
const renderer = (() => {
  try {
    // N8AO renders the scene without MSAA; multisampling its full-screen output buys nothing.
    return new THREE.WebGLRenderer({ canvas, antialias: quality.antialias && !withAo });
  } catch (e) {
    title.fail("This browser can't show 3D graphics. Turn on hardware acceleration, or try another browser.", false);
    throw e;
  }
})();
const maxPixelRatio = Math.min(devicePixelRatio, quality.pixelRatio);
let pixelRatio = maxPixelRatio;
renderer.setPixelRatio(pixelRatio);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.9;
renderer.shadowMap.enabled = quality.shadows;
renderer.shadowMap.type = THREE.PCFShadowMap;
/** No auto-reload: it could loop. */
let halted = false;
function halt(message: string) {
  renderer.setAnimationLoop(null);
  if (halted) return;
  halted = true;
  document.querySelector<HTMLDialogElement>('dialog[open]')?.close(); // a modal sits above any z-index
  const note = document.createElement('div');
  note.textContent = message;
  Object.assign(note.style, {
    position: 'fixed', inset: '0', zIndex: '20', display: 'grid', placeContent: 'center', padding: '24px', visibility: 'visible',
    background: 'rgb(15 17 22 / 0.85)', font: '600 18px system-ui, sans-serif', textAlign: 'center', whiteSpace: 'pre-line', cursor: 'pointer',
    overflowWrap: 'anywhere',
  });
  note.addEventListener('click', () => location.reload());
  document.body.append(note);
}
// Once Rapier panics, every later call fails with "recursive use of an object", so report the first error.
let firstError: unknown;
addEventListener('error', (e) => (firstError ??= e.error));
const describe = (e: unknown) =>
  [String(e), ...String((e as Error | null)?.stack ?? '').split('\n').filter((l) => /:\d+:\d+/.test(l)).slice(0, 6)].join('\n').replaceAll(location.origin, '');
// Scenery frees its CPU copy (freeAfterUpload), so a lost context can't be restored.
canvas.addEventListener('webglcontextlost', () => halt('The graphics were reset. Tap to reload.'), { once: true });

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 1, 0.3, quality.drawDistance);
const environment = new Environment(scene, renderer, quality);
const weather = new Weather();
scene.add(weather.group);
const sky = initialSky(params);
environment.applySky(sky);
weather.setIntensity(sky.rain);
if (useLiveWeather(params)) {
  void liveWeather().then((w) => {
    if (!w) return;
    environment.applySky({ ...sky, cloud: Math.max(w.cloud, w.rain * 0.9), rain: w.rain });
    weather.setIntensity(w.rain);
  });
}

let composer: EffectComposer | null = null;
const aoModule = withAo ? import('./fx/ao') : null;
const draw = () => (composer ? composer.render() : renderer.render(scene, camera));

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  // Else adaptive resolution wouldn't shrink the AO buffers.
  composer?.setPixelRatio(renderer.getPixelRatio());
  composer?.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  applyFov();
}
/** Portrait shows less width, so it opens up 30%. */
function applyFov() {
  camera.fov = settings.fov * (camera.aspect < 1 ? 1.3 : 1);
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
onSettings(applyFov);
resize();

onLoadProgress((f) => title.progress(f * 0.8));
const json = <T>(url: string) => fetch(url).then((r) => (r.ok ? (r.json() as Promise<T>) : Promise.reject(new Error(`${url}: HTTP ${r.status}`))));
const t0 = performance.now();
const map = Promise.all([
  track(json<CityData>(asset('/map/city.json')), 14),
  track(json<GraphData>(asset('/map/graph.json')), 4),
  loadTextures(renderer, quality.textureSize, quality.anisotropy),
]);
// The city builds without these: they finish last on a slow link.
const late = Promise.all([
  Crowd.load(quality.peds + 24, quality.level === 'high' ? Infinity : 4),
  params.has('flat') ? Promise.resolve(null) : track(new THREE.TextureLoader().loadAsync(asset(quality.aerial)).catch(() => null), quality.level === 'high' ? 89 : 13),
]);
for (const load of [map, late]) load.catch(() => title.fail("Couldn't load Antwerp. Check your connection and try again."));
const [city, graph, textures] = await map;
if (aoModule) {
  composer = (await aoModule).createAoComposer(renderer, scene, camera);
  resize();
}
const freeze = (root: THREE.Object3D) => {
  root.traverse((o) => {
    o.updateMatrix();
    o.matrixAutoUpdate = false;
  });
  root.updateMatrixWorld(true);
};
clearTramTracks(city, graph.trams);
const signals = new TrafficSignals(city.props.signals, graph.drive, PROP_VIEW.signal * quality.detailView);
const props = createProps(city, quality.detailView, environment.night, signals);
const facadeDetail = createFacadeDetail(city.buildings, quality.detailView);
const signs = new Signs(city, renderer, 200 * quality.detailView, environment.night);
const landmarks = createLandmarks(city.landmarks, textures, (key) => operatorLogo(city, key));
operatorLogo(city, 'delijn').then((logo) => logo && showOperatorLogo(logo));
// Full detail covers the shadow box's corners.
const trees = createTrees(city.trees, Math.max(240 * quality.detailView, quality.shadowRange * 1.5));
const scenery = [
  createMarkings(graph.drive, city.crossings ?? []), props.group, facadeDetail.group, signs.group, createBuildings(city.buildings, textures, environment.night, chainFronts(city)),
  trees.group, landmarks, signals.group,
];
scene.add(...scenery);
scenery.forEach(freeze);
// Compile for where the game draws (AO: a render target, another variant), starting while the rest loads.
const warmTarget = composer ? new THREE.WebGLRenderTarget(4, 4) : null;
renderer.setRenderTarget(warmTarget);
if (!params.has('fly')) renderer.compile(scene, camera);
renderer.setRenderTarget(null);

const [crowd, aerial] = await late;
const t1 = performance.now();
if (aerial) {
  aerial.colorSpace = THREE.NoColorSpace; // linearised in the ground shader
  aerial.anisotropy = quality.anisotropy;
  aerial.wrapS = aerial.wrapT = THREE.ClampToEdgeWrapping;
}
const ground = createGround(city, textures, aerial);
scene.add(ground.group);
freeze(ground.group);
scenery.push(ground.group);
const bikes = new Bikes(city, crowd, 130 * quality.detailView);
scene.add(bikes.group);
title.progress(0.85);

const updateScenery = (dt: number, time: number) => {
  ground.update(time / 1000);
  props.update(camera.position);
  signals.update(Date.now());
  facadeDetail.update(camera.position);
  trees.update(camera.position);
  signs.update(camera.position, dt);
  weather.update(camera.position, dt);
};
let update: (dt: number, time: number) => void;
let rooms: THREE.Object3D | null = null;
const timing = { sim: 0, render: 0 };
if (params.has('fly')) {
  const fly = new FlyCam(camera, canvas, city.landmarks);
  const scooters = new Scooters(graph.walk, crowd, 130 * quality.detailView);
  scene.add(scooters.group);
  update = (dt, time) => {
    fly.update(dt);
    bikes.update(camera.position, [], null, 0, 1, dt);
    scooters.update(camera.position, [], null, 0, 1, dt);
    updateScenery(dt, time);
    environment.follow(fly.target);
    draw();
  };
} else {
  title.progress(0.9);
  const physics = await Physics.create(city);
  physics.world.timestep = 1 / quality.physicsHz;
  const breakables = new Breakables(physics, props); // before the game parks cars, so none park on a post
  scene.add(breakables.group);
  // Rapier queries only see colliders after a step, so spawns can check for walls and posts.
  physics.step();
  const scooters = new Scooters(graph.walk, crowd, 130 * quality.detailView, physics);
  const motorbikes = new Motorbikes(crowd, quality.vehicleView);
  const interiors = new Interiors(signs.doors, city.buildings, physics, environment, crowd);
  rooms = interiors.warmUp();
  scene.add(scooters.group, motorbikes.group, interiors.group);
  breakables.extras = (b) => (b.parts[0]?.kind === 'veloDock' ? bikes.clearDocks(b.x, b.z, 0.6) : []);
  const start = params.get('spawn') === 'grotemarkt' ? GROTE_MARKT_START : CENTRAAL_START;
  const input = new Input(canvas);
  const game = new Game(scene, camera, physics, input, city, graph, quality, crowd, interiors, breakables, bikes, scooters, motorbikes, signals, start);
  (window as unknown as { game: Game }).game = game;
  game.attachSettings(settingsPanel);
  json<District[]>(asset('/map/districts.json')).then((d) => game.attachDistricts(new Districts(d))).catch(() => {});
  if (params.has('fpv')) game.setFirstPerson(true);
  if (relay) {
    scatter(game.player, physics); // before Play: a jump after it would show
    void title.begun.then(() => game.attachMultiplayer(new Multiplayer(relay, playerName(params, title.typedName), game, physics, crowd, camera)));
  }
  const STEP = 1 / quality.physicsHz;
  let acc = 0;
  let playing = false;
  update = (dt, time) => {
    updateScenery(dt, time);
    if (playing) game.sampleInput();
    else {
      input.sample(); // drops the press that dismissed the title card
      playing = title.started;
    }
    const s0 = performance.now();
    acc = game.paused ? 0 : Math.min(acc + dt, 0.25);
    while (acc >= STEP) {
      game.fixedUpdate(STEP);
      acc -= STEP;
    }
    game.render(acc / STEP, playing || !start.intro ? dt : 0);
    const s1 = performance.now();
    environment.follow(game.focus);
    if (!game.mapOpen) draw();
    timing.sim += s1 - s0;
    timing.render += performance.now() - s1;
  };
}
// Compile the rest behind the loading screen, else play starts with a stutter.
title.progress(0.95);
renderer.setRenderTarget(warmTarget);
if (!params.has('fly')) await renderer.compileAsync(scene, camera);
renderer.setRenderTarget(null);
// Draw scenery once unculled so every chunk uploads now and frees its CPU copy.
{
  const unculled: THREE.Object3D[] = [];
  for (const root of scenery) {
    root.traverse((o) => {
      if (o.frustumCulled) {
        o.frustumCulled = false;
        unculled.push(o);
      }
    });
  }
  draw();
  for (const o of unculled) o.frustumCulled = true;
}
const t2 = performance.now();
loading.remove();
title.ready();
removeEventListener('error', failLoad);
if (rooms) {
  renderer.setRenderTarget(warmTarget);
  void renderer.compileAsync(rooms, camera, scene).then(() => warmTarget?.dispose());
  renderer.setRenderTarget(null);
} else warmTarget?.dispose();
console.info(`city: fetch ${(t1 - t0).toFixed(0)} ms, build ${(t2 - t1).toFixed(0)} ms, ${city.buildings.length} buildings, ${renderer.info.programs?.length} programs`);

let frames = 0, fpsTime = 0, lastFrame = performance.now(), failedFrames = 0;
renderer.info.autoReset = false;
const minPixelRatio = maxPixelRatio * 0.6;
let adaptFrames = 0, adaptTime = 0, slowSeconds = 0, fastSeconds = 0;
// Phones target 30 fps: Low Power Mode caps them there.
const [slowFps, fastFps, upAfter] = quality.level === 'high' ? [45, 57, 4] : [25, 29, 8];
function adaptResolution(dt: number) {
  adaptFrames++;
  adaptTime += dt;
  if (adaptTime < 1) return;
  const fps = adaptFrames / adaptTime;
  adaptFrames = adaptTime = 0;
  slowSeconds = fps < slowFps ? slowSeconds + 1 : 0;
  fastSeconds = fps > fastFps ? fastSeconds + 1 : 0;
  let next = pixelRatio;
  if (slowSeconds >= 2) next = Math.max(minPixelRatio, pixelRatio - 0.15);
  else if (fastSeconds >= upAfter) next = Math.min(maxPixelRatio, pixelRatio + 0.1);
  if (next !== pixelRatio) {
    pixelRatio = next;
    slowSeconds = fastSeconds = 0;
    renderer.setPixelRatio(pixelRatio);
    resize();
  }
}

if (!halted) renderer.setAnimationLoop((time) => {
  renderer.info.reset();
  // Not THREE.Timer: its dt sticks at 0 or goes negative around tab switches.
  const dt = Math.min(Math.max(time - lastFrame, 0) / 1000, 0.1);
  lastFrame = time;
  try {
    update(dt, time);
    failedFrames = 0;
  } catch (e) {
    if (++failedFrames >= 30) halt(`Something went wrong. Tap to reload.\n\n${describe(firstError ?? e)}`);
    throw e;
  }
  adaptResolution(dt);

  if (!showStats) return;
  frames++;
  fpsTime += dt;
  if (fpsTime >= 0.5) {
    const info = renderer.info.render;
    stats.textContent = `${(frames / fpsTime).toFixed(0)} fps · ${info.calls} draws · ${(info.triangles / 1e6).toFixed(2)}M tris\n` +
      `sim ${(timing.sim / frames).toFixed(1)} ms · render ${(timing.render / frames).toFixed(1)} ms · ` +
      `${quality.level} @${pixelRatio.toFixed(2)}x · ` +
      `load ${(t1 - t0).toFixed(0)} ms + build ${(t2 - t1).toFixed(0)} ms`;
    frames = 0;
    fpsTime = 0;
    timing.sim = timing.render = 0;
  }
});
