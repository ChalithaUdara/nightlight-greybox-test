// DOM HUD overlay. Reads sim state each frame; consumes routed events for
// tips/banners/flashes. All text lives here, not in the renderer.

import { BULB, WAVES, PLAYER, SHOP } from './sim/constants.js';

function el(tag, cls, parent) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  (parent || document.body).appendChild(e);
  return e;
}

export function createHud(root) {
  root.innerHTML = '';

  const crosshair = el('div', 'nl-crosshair', root);
  crosshair.textContent = '+';

  const topLeft = el('div', 'nl-topleft', root);
  const waveLabel = el('div', 'nl-wave', topLeft);
  const bulbRow = el('div', 'nl-bulbrow', topLeft);
  bulbRow.innerHTML = '<span>BULB</span><div class="nl-bar"><div class="nl-fill nl-bulbfill"></div></div>';
  const bulbFill = bulbRow.querySelector('.nl-bulbfill');
  const bankLabel = el('div', 'nl-bank', topLeft);
  const objLabel = el('div', 'nl-objective', topLeft);
  const netLabel = el('div', 'nl-net', topLeft);
  const bulbArrow = el('div', 'nl-bulbarrow', root);
  bulbArrow.textContent = '▲';
  const thiefArrow = el('div', 'nl-thiefarrow', root);
  thiefArrow.textContent = '▲';

  const botLeft = el('div', 'nl-botleft', root);
  botLeft.innerHTML = '<div class="nl-bulbrow"><span>STITCHING</span><div class="nl-bar"><div class="nl-fill nl-hpfill"></div></div></div><div class="nl-carry"></div>';
  const hpFill = botLeft.querySelector('.nl-hpfill');
  const carryLabel = botLeft.querySelector('.nl-carry');

  const botRight = el('div', 'nl-botright', root);

  const banner = el('div', 'nl-banner', root);
  const subBanner = el('div', 'nl-subbanner', root);
  const meterWrap = el('div', 'nl-meterwrap', root);
  meterWrap.innerHTML = '<div class="nl-meterlabel">HOLD STILL</div><div class="nl-bar nl-meterbar"><div class="nl-fill nl-meterfill"></div></div>';
  const meterFill = meterWrap.querySelector('.nl-meterfill');

  const tips = el('div', 'nl-tips', root);
  const prompt = el('div', 'nl-prompt', root);
  const flash = el('div', 'nl-flash', root);
  const freezeTint = el('div', 'nl-freezetint', root);

  const shopPanel = el('div', 'nl-shop', root);
  const endPanel = el('div', 'nl-end', root);
  const startPanel = el('div', 'nl-start', root);
  startPanel.innerHTML = `
    <h1>NIGHTLIGHT</h1>
    <p class="nl-grey">bedroom greybox — milestone 1</p>
    <p class="nl-how">① POP the Frights &nbsp;·&nbsp; ② GRAB the Spark they drop &nbsp;·&nbsp; ③ BANK it at the nightlight<br>
    Survive 5 waves until dawn. If the bulb goes out, the room falls to the Dark.</p>
    <p><b>Click to stand your watch</b></p>
    <p class="nl-small">WASD move · mouse aim · click shoot · Space hop (hold = parachute)<br>
    Shift sprint · E revive · R reload · Q / wheel swap gun · X hold still · 1/2/3 shop</p>`;

  let flashT = 0;
  let bannerT = 0;

  function showBanner(text, sub = '', dur = 2.4) {
    banner.textContent = text;
    subBanner.textContent = sub;
    bannerT = dur;
    banner.style.opacity = 1;
    subBanner.style.opacity = 1;
  }

  function addTip(text) {
    const t = el('div', 'nl-tip', tips);
    t.textContent = text;
    requestAnimationFrame(() => t.classList.add('nl-tip-show'));
    setTimeout(() => t.classList.add('nl-tip-hide'), 4600);
    setTimeout(() => t.remove(), 5400);
    while (tips.children.length > 3) tips.firstChild.remove();
  }

  let hitmarkT = 0;
  let bulbWarnCd = 0;

  // signed angle from the player's facing to a world point: 0 ahead, + right
  function bearingTo(p, x, z) {
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    const dx = x - p.pos.x, dz = z - p.pos.z;
    const len = Math.hypot(dx, dz) || 1;
    const cross = fx * (dz / len) - fz * (dx / len);
    const dot = fx * (dx / len) + fz * (dz / len);
    return Math.atan2(cross, dot);
  }

  function onEvent(ev, state) {
    if (state) lastState = state;
    if (ev.t === 'tip') addTip(ev.text);
    else if (ev.t === 'hitmark') hitmarkT = 0.12;
    else if (ev.t === 'pod' && state && !state.attract) {
      const b = bearingTo(state.players[0], ev.x, ev.z);
      const dir = Math.abs(b) < Math.PI / 4 ? 'AHEAD' : Math.abs(b) > (3 * Math.PI) / 4 ? 'BEHIND YOU' : b > 0 ? 'to the RIGHT' : 'to the LEFT';
      addTip(`Frights emerging ${dir}…`);
    } else if (ev.t === 'bulbHit') {
      flashT = Math.max(flashT, 0.15);
      if (bulbWarnCd <= 0) {
        showBanner('THE LIGHT IS UNDER ATTACK!', 'get back and defend it', 1.3);
        bulbWarnCd = 6;
      }
    }
    else if (ev.t === 'flash') flashT = 0.35;
    else if (ev.t === 'wave') showBanner(`WAVE ${ev.wave}`, ev.wave === WAVES.budgets.length ? 'the last one — hold!' : '');
    else if (ev.t === 'intermission') showBanner('WAVE CLEAR', 'catch your breath — spend your Spark', 3);
    else if (ev.t === 'freezeWarn') showBanner('SAM IS STIRRING…', 'freeze when the room goes quiet', 2);
    else if (ev.t === 'freezeStart') showBanner('HOLD STILL', '', 1.4);
    else if (ev.t === 'gasp') showBanner('SAM GASPED!', 'the Frights are enraged', 2);
    else if (ev.t === 'stolen') showBanner('SPARK STOLEN', `a Snatcher escaped with ${ev.amount}`, 1.8);
    else if (ev.t === 'dissolve') showBanner('THE DARK RECALLS ITS OWN', 'stragglers dissolved into Spark', 2.2);
    else if (ev.t === 'won') showEnd(true);
    else if (ev.t === 'lost') showEnd(false, ev.why);
  }

  let endShown = false;
  let lastState = null;
  let lastSelfId = 0;

  function setNet(text) {
    netLabel.textContent = text || '';
  }

  function showEnd(won, why) {
    if (endShown) return;
    endShown = true;
    const s = lastState;
    const st = s ? s.stats : {};
    const p0 = s ? (s.players.find((pp) => pp.id === lastSelfId) || s.players[0]) : { stats: {} };
    const acc = p0.stats.shots ? Math.round((100 * p0.stats.hits) / p0.stats.shots) : 0;
    endPanel.innerHTML = `
      <h1 class="${won ? 'nl-dawn' : 'nl-dark'}">${won ? 'DAWN' : 'the room went dark'}</h1>
      <p class="nl-grey">${won ? 'Sam slept through the night. The shelf is safe.' : why === 'team' ? 'Every toy popped apart.' : 'The Frights smashed the bulb.'}</p>
      <table>
        <tr><td>waves held</td><td>${st.waveReached ?? 0} / ${WAVES.budgets.length}</td></tr>
        <tr><td>spark banked</td><td>${st.sparkBanked ?? 0}</td></tr>
        <tr><td>spark lost to the dark</td><td>${(st.sparkFaded ?? 0) + (st.sparkStolen ?? 0)}</td></tr>
        <tr><td>frights popped</td><td>${st.frightsKilled ?? 0}</td></tr>
        <tr><td>toys snapped back</td><td>${st.revives ?? 0}</td></tr>
        <tr><td>your accuracy</td><td>${acc}%</td></tr>
      </table>
      <p><b>Press Enter to stand watch again</b></p>`;
    endPanel.style.display = 'flex';
  }

  function hideEnd() {
    endShown = false;
    endPanel.style.display = 'none';
  }

  function update(state, dt, opts = {}) {
    lastState = state;
    lastSelfId = opts.selfId ?? 0;
    const p0 = state.players.find((pp) => pp.id === lastSelfId) || state.players[0];

    startPanel.style.display = opts.started ? 'none' : 'flex';
    crosshair.style.display = opts.started && !opts.attract && state.phase !== 'won' && state.phase !== 'lost' ? 'block' : 'none';

    // bars
    bulbFill.style.width = `${state.bulb.hp}%`;
    bulbFill.style.background = state.bulb.hp > 35 ? '#ffb347' : '#ff5d5d';
    hpFill.style.width = `${(100 * p0.hp) / PLAYER.hp}%`;
    hpFill.style.background = p0.hp > 35 ? '#9fdc7f' : '#ff5d5d';
    const alive = state.frights.filter((f) => f.type !== 'target').length;
    waveLabel.textContent =
      state.phase === 'drill' ? 'PARADE DRILL' :
      state.phase === 'intermission' ? `NEXT WAVE IN ${Math.ceil(state.phaseTimer)}` :
      state.phase === 'wave'
        ? `WAVE ${state.wave} / ${WAVES.budgets.length} · ${alive} out${state.budgetLeft > 0 ? ' · more coming…' : alive > 0 ? ' · last of them!' : ''}`
        : '';
    bankLabel.textContent = `⬢ ${state.teamSpark} banked`;
    carryLabel.textContent = p0.carrying > 0 ? `✦ carrying ${p0.carrying} / ${PLAYER.carryCap} — you're glowing` : '';

    // a fleeing thief outranks every other objective (it's on a timer)
    const thief = state.phase === 'wave'
      ? state.frights.find((fr) => fr.type === 'snatcher' && fr.carrying > 0)
      : null;

    // the one-line answer to "what should I be doing right now?"
    objLabel.textContent =
      state.phase === 'drill' ? '▸ warm-up: shoot the 3 targets' :
      state.phase === 'intermission' ? '▸ catch your breath — spend your Spark (1 / 2 / 3)' :
      state.phase !== 'wave' ? '' :
      thief ? '▸ STOP THE THIEF — kill it and it drops the Spark!' :
      p0.carrying > 0 ? '▸ BANK your Spark — follow the arrow to the light' :
      state.sparks.length > 0 ? '▸ Spark on the floor — grab it before it fades!' :
      '▸ defend the nightlight — pop the Frights';

    // violet arrow tracks the nearest loot-carrying snatcher
    const showThiefArrow = !!thief && !p0.downed && !opts.attract;
    thiefArrow.style.display = showThiefArrow ? 'block' : 'none';
    if (showThiefArrow) {
      const b = bearingTo(p0, thief.pos.x, thief.pos.z);
      thiefArrow.style.transform = `translateX(-50%) rotate(${b}rad)`;
    }

    // bank-direction arrow while carrying
    const showArrow = state.phase === 'wave' && p0.carrying > 0 && !p0.downed && !opts.attract;
    bulbArrow.style.display = showArrow ? 'block' : 'none';
    if (showArrow) {
      const b = bearingTo(p0, 0, 0);
      bulbArrow.style.transform = `translateX(-50%) rotate(${b}rad)`;
    }
    bulbWarnCd = Math.max(0, bulbWarnCd - dt);

    // weapon (hints stay visible — a fading tip is not a control scheme)
    if (p0.downed) {
      botRight.textContent = 'POPPED APART — hold on…';
    } else if (p0.activeWeapon === 'dart') {
      if (p0.reloadTimer > 0) botRight.textContent = 'DART — reloading…   Q: pea';
      else if (p0.dart.mag === 0 && p0.dart.reserve === 0) botRight.textContent = 'DART EMPTY — walk over your darts!   Q: pea';
      else if (p0.dart.mag === 0) botRight.textContent = `DART 0 | ${p0.dart.reserve} — R reload   Q: pea`;
      else botRight.textContent = `DART ${p0.dart.mag} | ${p0.dart.reserve}   Q: pea`;
    } else {
      botRight.textContent = `PEA-SHOOTER ∞${state.dartUnlocked ? '   Q: dart' : ''}`;
    }

    // shop
    if (state.phase === 'intermission') {
      shopPanel.style.display = 'block';
      const can = (c) => state.teamSpark >= c;
      shopPanel.innerHTML = `
        <div class="nl-shoptitle">⬢ ${state.teamSpark} — spend it:</div>
        <div class="${can(SHOP.repair.cost) && state.bulb.hp < 100 ? '' : 'nl-grey'}">1 — repair bulb (+${SHOP.repair.amount})  ·  ${SHOP.repair.cost}</div>
        <div class="${can(SHOP.radius.cost) && state.bulb.radiusLevel < BULB.maxRadiusLevel ? '' : 'nl-grey'}">2 — brighter glow (+1m, the Dark notices)  ·  ${SHOP.radius.cost}</div>
        <div class="${!state.dartUnlocked && can(SHOP.dart.cost) ? '' : 'nl-grey'}">3 — dart blaster ${state.dartUnlocked ? '(owned)' : ''}  ·  ${SHOP.dart.cost}</div>`;
    } else {
      shopPanel.style.display = 'none';
    }

    // freeze meter
    const fz = state.freeze;
    meterWrap.style.display = fz.active || fz.warning ? 'block' : 'none';
    meterFill.style.width = `${fz.meter * 100}%`;
    freezeTint.style.opacity = fz.active ? 0.22 : fz.warning ? 0.1 : 0;

    // revive prompt
    let promptText = '';
    if (!p0.downed) {
      for (const q of state.players) {
        if (!q.downed) continue;
        const d = Math.hypot(q.pos.x - p0.pos.x, q.pos.z - p0.pos.z);
        if (d < 2.2) {
          promptText = d <= 1.4
            ? `HOLD E — snapping together ${Math.round((q.reviveProgress / PLAYER.reviveTime) * 100)}%`
            : 'a toy is down — get closer';
          break;
        }
      }
    } else {
      const rescuer = state.players.find((q) => !q.downed && q.isBot);
      promptText = rescuer ? 'hold on — help is coming' : '';
    }
    prompt.textContent = promptText;

    // hitmarker: crosshair flares on connect
    hitmarkT = Math.max(0, hitmarkT - dt);
    crosshair.textContent = hitmarkT > 0 ? '✕' : '+';
    crosshair.style.color = hitmarkT > 0 ? '#fff1c9' : '#ffd76a';

    // decay banner/flash
    bannerT -= dt;
    if (bannerT <= 0) {
      banner.style.opacity = 0;
      subBanner.style.opacity = 0;
    }
    flashT = Math.max(0, flashT - dt);
    flash.style.opacity = flashT > 0 ? Math.min(0.45, flashT * 1.6) : 0;
  }

  return { update, onEvent, hideEnd, showBanner, setNet };
}

export const HUD_CSS = `
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; overflow: hidden; background: #0a0714; }
  #game { width: 100vw; height: 100vh; display: block; }
  #hud { position: fixed; inset: 0; pointer-events: none; font-family: ui-monospace, Menlo, monospace; color: #e9e4d4; user-select: none; }
  .nl-crosshair { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -52%); font-size: 22px; color: #ffd76a; text-shadow: 0 0 6px #000; }
  .nl-topleft { position: absolute; top: 14px; left: 16px; display: flex; flex-direction: column; gap: 6px; }
  .nl-wave { font-size: 15px; letter-spacing: 2px; color: #ffd76a; }
  .nl-bulbrow { display: flex; align-items: center; gap: 8px; font-size: 11px; letter-spacing: 1px; }
  .nl-bar { width: 170px; height: 10px; background: #241d33; border: 1px solid #3a3150; }
  .nl-fill { height: 100%; width: 100%; background: #ffb347; transition: width .15s; }
  .nl-bank { font-size: 13px; color: #ffd76a; }
  .nl-objective { font-size: 12px; letter-spacing: 1px; color: #c9b98a; margin-top: 2px; }
  .nl-net { font-size: 12px; letter-spacing: 1px; color: #9adfff; margin-top: 2px; }
  .nl-bulbarrow { display: none; position: absolute; left: 50%; top: 60%; font-size: 30px; color: #ffd76a; text-shadow: 0 0 14px rgba(255,179,71,.8); transform-origin: center; }
  .nl-thiefarrow { display: none; position: absolute; left: 50%; top: 52%; font-size: 26px; color: #a25dff; text-shadow: 0 0 14px rgba(162,93,255,.9); transform-origin: center; }
  .nl-how { font-size: 14px; line-height: 1.8; color: #ffe9b8; }
  .nl-botleft { position: absolute; bottom: 18px; left: 16px; display: flex; flex-direction: column; gap: 6px; }
  .nl-carry { font-size: 12px; color: #ffd76a; text-shadow: 0 0 8px #ffb347; }
  .nl-botright { position: absolute; bottom: 18px; right: 18px; font-size: 14px; letter-spacing: 1px; }
  .nl-banner { position: absolute; top: 22%; width: 100%; text-align: center; font-size: 44px; font-weight: 700; letter-spacing: 6px; color: #ffd76a; text-shadow: 0 0 18px rgba(255,179,71,.5); opacity: 0; transition: opacity .4s; }
  .nl-subbanner { position: absolute; top: calc(22% + 54px); width: 100%; text-align: center; font-size: 14px; color: #b9b2a4; opacity: 0; transition: opacity .4s; }
  .nl-meterwrap { position: absolute; top: 34%; left: 50%; transform: translateX(-50%); display: none; text-align: center; }
  .nl-meterlabel { font-size: 18px; letter-spacing: 4px; color: #9adfff; margin-bottom: 6px; }
  .nl-meterbar { width: 240px; }
  .nl-meterfill { background: #9adfff; width: 0%; }
  .nl-tips { position: absolute; bottom: 92px; width: 100%; display: flex; flex-direction: column; align-items: center; gap: 4px; }
  .nl-tip { font-size: 13px; color: #ffe9b8; background: rgba(20,14,34,.75); padding: 5px 12px; border: 1px solid #3a3150; opacity: 0; transform: translateY(6px); transition: all .3s; }
  .nl-tip-show { opacity: 1; transform: none; }
  .nl-tip-hide { opacity: 0; }
  .nl-prompt { position: absolute; top: 58%; width: 100%; text-align: center; font-size: 15px; color: #9fdc7f; }
  .nl-flash { position: absolute; inset: 0; background: radial-gradient(ellipse at center, transparent 40%, rgba(255,60,60,.7)); opacity: 0; }
  .nl-freezetint { position: absolute; inset: 0; background: #4a7fd4; opacity: 0; transition: opacity .3s; mix-blend-mode: overlay; }
  .nl-shop { display: none; position: absolute; top: 30%; left: 50%; transform: translateX(-50%); background: rgba(16,11,28,.85); border: 1px solid #3a3150; padding: 14px 20px; font-size: 14px; line-height: 1.8; }
  .nl-shoptitle { color: #ffd76a; margin-bottom: 4px; }
  .nl-grey { color: #6f6884; }
  .nl-small { font-size: 12px; line-height: 1.7; }
  .nl-end, .nl-start { position: absolute; inset: 0; display: none; flex-direction: column; align-items: center; justify-content: center; gap: 10px; background: rgba(8,5,16,.82); text-align: center; }
  .nl-start { display: flex; }
  .nl-end h1, .nl-start h1 { font-size: 52px; letter-spacing: 10px; margin: 0 0 6px; }
  .nl-start h1 { color: #ffd76a; text-shadow: 0 0 24px rgba(255,179,71,.6); }
  .nl-dawn { color: #ffd76a; text-shadow: 0 0 24px rgba(255,179,71,.8); }
  .nl-dark { color: #8a3cff; text-shadow: 0 0 18px rgba(138,60,255,.6); font-size: 34px !important; letter-spacing: 4px; }
  .nl-end table { border-collapse: collapse; font-size: 14px; margin: 8px 0; }
  .nl-end td { padding: 3px 14px; border-bottom: 1px solid #2a2438; }
  .nl-end td:last-child { color: #ffd76a; text-align: right; }
`;
