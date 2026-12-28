import assert from 'node:assert/strict';
import { withBattle } from './core_battle_d3d11.mjs';

await withBattle('.', async (page, refs) => {
  const result = await page.evaluate(async () => {
    const units = await import('/src/core/units.js');
    const map = await import('/src/core/map.js');
    const combat = await import('/src/core/combat.js');
    const { cloneState } = await import('/src/core/state.js');
    const { getAvailableMoveAp: move, getAvailableCombatAp: fire } = await import('/src/core/config.js');
    const check = (pass, message) => { if (!pass) throw Error(message); };
    const own = S.units.filter(u => u.team === 'player' && u.typeId !== 'hq_bunker');
    const card = u => document.querySelector('#hud6a-squad-strip [data-uid="' + u.uid + '"]');
    for (const u of own) {
      check(u.ap === 5 && move(u) === 3 && fire(u) === 2, 'start ' + u.typeId);
      check(card(u)?.textContent.includes('ХОД 3/3 • БОЙ 2'), 'card ' + u.typeId + ' ' + card(u)?.textContent);
      L.ui._rosterHoveredUid = u.uid;
      L.ui.syncHud6aUnitHoverCard(S, L.uiState, R);
      const hAp = document.querySelector('#hud6a-unit-hover-card .hud6a-hc-ap-val')?.textContent?.trim();
      check(hAp === 'ХОД 3/3 • БОЙ 2', 'hover-dossier ' + u.typeId + ' ' + hAp);
      L.ui._dossierOpenUid = u.uid;
      L.ui._renderSquadDossier(S, L.uiState);
      check(document.getElementById('hud6a-dos-body')?.textContent?.includes('ХОД 3/3 • БОЙ 2'), 'dossier ' + u.typeId);
    }
    L.ui.closeSquadDossier();
    L.ui.clearRosterHoverCard();
    const rpgCard = document.getElementById('hud6a-w-rpg');
    check(rpgCard?.dataset.apCost === '2' && rpgCard?.textContent?.includes('2/2'), 'rpg-preview ' + rpgCard?.dataset.apCost);
    const audit = cloneState(S);
    audit.units = [];
    audit.grid[7][10].type = 'crater';
    let cells = 0;
    for (let y = 0; y < S.height; y++) for (let x = 0; x < S.width; x++) {
      cells++;
      const t = audit.grid[y][x];
      for (const u of own) {
        const cost = map.getMoveCost(audit, u, x, y);
        if (['grass','road','crater'].includes(t.type) && !t.hasBarricade && !t.sealedRubble)
          check(cost === 1, [x,y,t.type,u.typeId,cost].join('/'));
        if (['tnk','apc'].includes(u.typeId) && ['building','ruins','urban_block'].includes(t.type))
          check(!Number.isFinite(cost), 'wall');
      }
    }
    for (const id of ['tnk', 'mor', 'fpv_fiber','inf']) {
      const s = cloneState(S);
      const u = s.units.find(v => v.team === 'player' && v.typeId === id);
      s.units = [u];
      u.x = 10;
      u.y = 10;
      s.grid[10] = s.grid[10].map(() => ({type:'road'}));
      if (id === 'fpv_fiber') {
        check(units.moveUnit(s,u,7,10).ok && !combat.hasAnyAvailableAction(s,u), 'empty sky');
      } else if (id === 'inf') {
        u.hp -= 10;
        check(units.executeFieldBandage(s,u).ok && fire(u) === 1, 'medkit');
        check(units.executeDefend(s,u).ok && !u.ap && !move(u) && !fire(u), 'defend');
      } else {
        const enemy = units.createUnit(s,'tnk','enemy',13,10);
        enemy.spotted = true;
        s.units.push(enemy);
        check(combat.resolveAttack(s,u,13,10).ok, 'fire ' + id);
        check(!combat.resolveAttack(s,u,13,10).ok && fire(u) === 0 && move(u) === 3 && u.ap === 3, 'repeat ' + id);
        check(map.getReachableTiles(s,u).some(m => m.x === 7 && m.y === 10), 'retreat ' + id);
      }
    }
    const a = own.find(u => u.x === 10 && u.y === 10);
    S.selectedUnitId = a.uid;
    const order = units.moveUnit(S,a,10,7);
    check(order.ok && a.y === 7 && !move(a) && fire(a) === 2 && a.ap === 2, JSON.stringify(order));
    const b = units.createUnit(S,'ass','player',10,8);
    S.units.push(b);
    check(!units.canSwapUnits(S,b,a).ok, 'fourth step');
    S.units.pop();
    L._recomputeHighlights();
    L.ui.updateHud(S,L.uiState);
    return { cells, mobile: own.length, shown: card(a)?.textContent, cost: order.cost };
  });
  console.log(result);
  assert.equal(result.mobile, 13);
  assert.equal(result.cells, 252);
  assert.match(result.shown, /ХОД 0\/3 • БОЙ 2/);
  await page.waitForTimeout(700);
  const alley = await page.evaluate(()=>__measureFrames(110));
  console.log({alley});
  assert.ok(alley.p95FrameMs<=16.8);
  await page.screenshot({ path: refs + '/core1_unified_3_2_alley_step3_d3d11.png' });
});
