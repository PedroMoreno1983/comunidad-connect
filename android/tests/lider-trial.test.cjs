const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { JSDOM } = require('jsdom');
const source = readFileSync(join(__dirname, '../app/src/main/assets/lider-trial.js'), 'utf8');
const sku = '00780292077754';
const add = '<button data-automation-id="atc">Agregar</button>';
const plus = '<button aria-label="Aumentar"></button>';
const field = n => '<input aria-label="Cantidad" value="'+n+'">';
const stepper = (n, reported=n) => '<div data-testid="quantity-stepper">' +
  '<button data-testid="quantity-stepper-dec-button" aria-label="Reducir las unidades Leche, Cantidad actual de '+reported+'"></button>' +
  '<span data-testid="quantity-label">'+n+'</span>' +
  '<button data-testid="quantity-stepper-inc-button" aria-label="Aumentar las unidades Leche, Cantidad actual de '+reported+'"></button></div>';
test('lee el contador móvil y aumenta una sola vez', () => {
  const t = page(product(stepper(1)));
  assert.equal(t.run('read'),'1');
  assert.equal(t.run('add',1),'clicked');
  assert.equal(t.clicks(),1);
  const stale = page(product(stepper(2,1)));
  assert.equal(stale.run('read'),'unknown');
  assert.notEqual(stale.run('add',1),'clicked');
  assert.equal(stale.clicks(),0);
});
test('dos enlaces a la misma fila no se cuentan dos veces', () => {
  const link = '<a aria-label="Leche, 2 en el carro" href="/ip/seort/'+sku+'">Leche</a>';
  const row = '<div>'+link+link+stepper(2)+'</div>';
  assert.equal(page(row,'/cart').run('cart'),'2');
  assert.equal(page(row+row,'/cart').run('cart'),'unknown');
  assert.equal(page(row.replace('2 en','1 en'),'/cart').run('cart'),'unknown');
});
test('sin botón no pulsa una recomendación', () => {
  const t = page(product('') + add);
  assert.equal(t.run(),'pending');
  assert.equal(t.clicks(),0);
});
const product = contents => '<main><h1>Leche</h1><div data-testid="buy-box">'+contents+'</div></main>';
function page(html, path='/ip/milk/'+sku, host='www.lider.cl') {
  const { window } = new JSDOM(html, { url:'https://'+host+path, runScripts:'outside-only' });
  let clicks = 0;
  window.document.addEventListener('click', () => clicks++);
  window.HTMLElement.prototype.getClientRects = () => [1];
  const run = window.eval(source);
  return { run: (op='add', old=0) => run(sku, op, old), clicks: () => clicks };
}
test('solo la ficha exacta, nunca recomendaciones', () => {
  const t = page(add+product(add));
  assert.equal(t.run(), 'clicked');
  assert.equal(t.clicks(), 1);
});
test('rechaza dominio, SKU y canonical distintos', () => {
  for (const t of [page(product(add), '/ip/milk/999'), page(product(add), '/ip/milk/'+sku,'other.test'),
    page('<link rel="canonical" href="/ip/milk/888">'+product(add))]) {
    assert.equal(t.run(),'stop');
    assert.equal(t.clicks(),0);
  }
});
test('detiene ante captcha sin pulsaciones', () => {
  const t = page('<iframe src="/captcha"></iframe>'+product(add));
  assert.equal(t.run(),'challenge');
  assert.equal(t.clicks(),0);
});
test('no duplica cantidades ni decide entre dos controles', () => {
  for (const t of [page(product(add+add)), page(product(field(2)+plus)), page(product(add)+product(add))]) {
    assert.notEqual(t.run(),'clicked');
    assert.equal(t.clicks(),0);
  }
});
test('incrementa únicamente la cantidad observada', () => {
  const t = page(product(field(1)+plus));
  assert.equal(t.run('read'),'1');
  assert.equal(t.run('add',2),'stop');
  assert.equal(t.run('add',1),'clicked');
  assert.equal(t.clicks(),1);
});
test('el carro distingue cantidades exactas, exceso y filas ambiguas', () => {
  const row = n => '<div data-testid="cart-item"><a href="/ip/milk/'+sku+'">Leche</a>'+field(n)+'</div>';
  for (const n of [1,2,3]) assert.equal(page(row(n),'/cart').run('cart'),String(n));
  for (const html of [row(2)+row(2), row(2).replace(sku,'999'), ''])
    assert.equal(page(html,'/cart').run('cart'),'unknown');
});

test('distingue stock agotado de un botón pendiente sin agregar reemplazos', () => {
  for (const content of ['Agotado','<button disabled data-automation-id="atc">Sin stock</button>', 'No disponible']) {
    const t = page(product(content) + add);
    assert.equal(t.run(), 'unavailable');
    assert.equal(t.clicks(), 0);
  }
  const bare = '<main><h1>Leche</h1></main>';
  const badge = id => '<div data-item-id="'+id+'"><span>Agotado</span></div>';
  assert.equal(page(bare + badge(sku)).run(), 'unavailable');
  assert.equal(page(bare + badge('999')).run(), 'pending');
  assert.equal(page(bare + '<article>'+badge(sku)+'</article>').run(), 'pending');
  assert.equal(page(product(add) + badge('999')).run(), 'clicked');
});
