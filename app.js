// Shortcut: $('status') finds the element with id="status"
const $ = (id) => document.getElementById(id);

let worker; // the text reader, created once and reused
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}
// Cut a horizontal strip out of the photo. top and height are fractions (0 to 1).
function cropStrip(img, top, height) {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = Math.round(1200 * (img.height * height) / img.width);
  canvas.getContext('2d').drawImage(
    img,
    0, img.height * top, img.width, img.height * height, // from the photo
    0, 0, canvas.width, canvas.height                    // onto the canvas
  );
  return canvas;
}
function guessName(text) {
  const skip = ['basic', 'stage', 'trainer', 'evolves', 'from'];
  const words = text.match(/[A-Za-z'é-]{3,}/g) || [];
  return words.find((w) => !skip.includes(w.toLowerCase())) || '';
}
$('photo').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  $('status').textContent = 'Reading card...';
  try {
    const img = await loadImage(file);
    if (!worker) worker = await Tesseract.createWorker('eng');

    const top = await worker.recognize(cropStrip(img, 0, 0.15));
    const bottom = await worker.recognize(cropStrip(img, 0.85, 0.15));

    $('nameInput').value = guessName(top.data.text);
    const number = bottom.data.text.match(/(\d{1,3})\s*\/\s*(\d{1,3})/);
    $('numberInput').value = number ? `${number[1]}/${number[2]}` : '';
    $('status').textContent = 'Check the fields, then tap Search.';
  } catch (error) {
    console.error(error);
    $('status').textContent = 'Could not read the photo. Type the name instead.';
  }
  event.target.value = ''; // lets you pick the same photo again
});
const API = 'https://api.tcgdex.net/v2/en';
let bank = JSON.parse(localStorage.getItem('cardBank') || '[]');

// Helper that creates an element with some text in it
function make(tag, text = '') {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Request failed: ${response.status}`);
  return response.json();
}
$('searchBtn').addEventListener('click', async () => {
  const name = $('nameInput').value.trim();
  if (!name) return;
  const [number, total] = $('numberInput').value.split('/').map((n) => parseInt(n, 10));
  $('status').textContent = 'Searching...';
  try {
    let cards = await getJson(`${API}/cards?name=${encodeURIComponent(name)}`);
    if (number) cards = cards.filter((c) => parseInt(c.localId, 10) === number);

    // Fetch the details (including the set) of up to 20 matches
    const details = await Promise.all(
      cards.slice(0, 20).map((c) => getJson(`${API}/cards/${c.id}`))
    );
    // Sets whose size matches the "/102" part go first
    details.sort((a, b) =>
      (b.set.cardCount.official === total) - (a.set.cardCount.official === total));

    showResults(details);
    $('status').textContent = details.length ? 'Pick your card.' : 'No match found.';
  } catch (error) {
    console.error(error);
    $('status').textContent = 'Search failed. Check your connection.';
  }
});
function cardBox(imageUrl) {
  const box = make('div');
  box.className = 'card';
  if (imageUrl) {
    const img = make('img');
    img.src = `${imageUrl}/low.webp`;
    box.append(img);
  }
  const info = make('div');
  box.append(info);
  return { box, info };
}
function showResults(cards) {
  $('results').replaceChildren();
  for (const card of cards) {
    const { box, info } = cardBox(card.image);

    const link = make('a', 'Check price on PriceCharting');
    const query = `${card.name} ${card.set.name} ${card.localId}`;
    link.href = `https://www.pricecharting.com/search-products?type=prices&q=${encodeURIComponent(query)}`;
    link.target = '_blank';

    const condition = make('select');
    for (const c of ['Near mint', 'Played', 'Damaged', 'Graded']) condition.append(make('option', c));

    const price = make('input');
    price.type = 'number';
    price.step = '0.01';
    price.placeholder = 'Price in $';

    const save = make('button', 'Save to bank');
    save.addEventListener('click', () => {
      bank.push({
        key: Date.now(), name: card.name, set: card.set.name,
        number: card.localId, image: card.image,
        condition: condition.value, price: Number(price.value) || 0,
      });
      storeAndShow();
      $('results').replaceChildren();
      $('status').textContent = `${card.name} saved.`;
    });

    info.append(make('strong', card.name), make('div', `${card.set.name} · #${card.localId}`),
      link, condition, price, save);
    $('results').append(box);
  }
}
function storeAndShow() {
  localStorage.setItem('cardBank', JSON.stringify(bank));
  $('collection').replaceChildren();
  for (const item of bank) {
    const { box, info } = cardBox(item.image);
    const remove = make('button', 'Remove');
    remove.addEventListener('click', () => {
      if (!confirm(`Remove ${item.name}?`)) return;
      bank = bank.filter((other) => other.key !== item.key);
      storeAndShow();
    });
    info.append(make('strong', item.name), make('div', `${item.set} · #${item.number}`),
      make('div', `${item.condition} · $${item.price.toFixed(2)}`), remove);
    $('collection').append(box);
  }
  $('total').textContent = bank.reduce((sum, item) => sum + item.price, 0).toFixed(2);
}
$('exportBtn').addEventListener('click', () => {
  const link = make('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(bank)], { type: 'application/json' }));
  link.download = 'card-bank-backup.json';
  link.click();
});

$('importInput').addEventListener('change', async (event) => {
  if (!confirm('Replace your current bank with this backup?')) return;
  bank = JSON.parse(await event.target.files[0].text());
  storeAndShow();
});

storeAndShow(); // show saved cards when the app opens