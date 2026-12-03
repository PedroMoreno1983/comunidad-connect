import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const compose = fs.readFileSync(new URL('../compose.yaml', import.meta.url), 'utf8');
const automation = fs.readFileSync(new URL('../src/automation.mjs', import.meta.url), 'utf8');

test('uses the stock browser, preserving merchant gate behavior', () => {
  assert.match(compose, /image: selenium\/standalone-chromium:4\.46\.0-20260707/);
  assert.doesNotMatch(compose, /vpn:|RESIDENTIAL_PROXY_|browser\.Dockerfile/);
  assert.doesNotMatch(automation, /AutomationControlled|excludeSwitches|--proxy-server|LIDER_CART_API_SCRIPT/);
  assert.match(automation, /if \(!reachable\) return false/);
});
