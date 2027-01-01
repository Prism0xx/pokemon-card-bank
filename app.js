// Shortcut: $('status') finds the element with id="status". Block 1a
const $ = (id) => document.getElementById(id);

let worker; // the text reader, created once and reused Block 2
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}
let workerLang;
let digitWorker;
let stream = null;
let matches = [];
let page = 0;

const LANGUAGES = {
  'en':    { ocr: 'eng',     poke: ['en'],            tag: '' },
  'ja':    { ocr: 'jpn',     poke: ['ja-hrkt', 'ja'], tag: 'japanese' },
  'zh-tw': { ocr: 'chi_tra', poke: ['zh-hant'],       tag: 'chinese' },
  'zh-cn': { ocr: 'chi_sim', poke: ['zh-hans'],       tag: 'chinese' },
};
const api = () => `https://api.tcgdex.net/v2/${$('language').value}`;
const POKE = 'https://pokeapi.co/api/v2/pokemon-species';
let typedName = '';
const translations = {};

async function machineTranslate(text) {
  if (translations[text]) return translations[text];
  try {
    const from = $('language').value;
    const data = await getJson(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${from}|en`);
    if (Number(data.responseStatus) !== 200) return text;
    translations[text] = data.responseData.translatedText;
    return translations[text];
  } catch (error) {
    return text;
  }
}

async function translateCard(card) {
  if ($('language').value === 'en') return card;
  const original = card.name;
  let english = typedName;
  if (card.dexId?.length) {
    const species = await getJson(`${POKE}/${card.dexId[0]}`);
    const suffix = original.match(/(ex|EX|GX|VMAX|VSTAR|V)$/);
    english = species.names.find((n) => n.language.name === 'en').name;
    if (suffix) english += ` ${suffix[0]}`;
  }
  if (!english) english = await machineTranslate(original);
  card.english = english;
  card.name = `${english} (${original})`;
  card.set.name = `${await machineTranslate(card.set.name)} (${card.set.id})`;
  return card;
}

// Cut a horizontal strip out of the photo. top and height are fractions (0 to 1). Block 3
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

// Block 4
function cropNumber(img, left) {
  const canvas = document.createElement('canvas');
  const width = img.width * 0.5;
  const height = img.height * 0.12;
  canvas.width = 1200;
  canvas.height = Math.round(1200 * height / width);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, img.width * left, img.height * 0.88, width, height,
    0, 0, canvas.width, canvas.height);

  const picture = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const p = picture.data;
  for (let i = 0; i < p.length; i += 4) {
    const grey = 0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2];
    p[i] = p[i + 1] = p[i + 2] = (grey - 128) * 1.6 + 128;
  }
  ctx.putImageData(picture, 0, 0);
  return canvas;
}

async function readNumber(img) {
  if (!digitWorker) {
    digitWorker = await Tesseract.createWorker('eng');
    await digitWorker.setParameters({
      tessedit_char_whitelist: '0123456789/',
      tessedit_pageseg_mode: '11',
    });
  }
  for (const left of [0, 0.5]) {
    const text = (await digitWorker.recognize(cropNumber(img, left))).data.text;
    const number = text.match(/(\d{1,3})\s*\/\s*(\d{1,3})/);
    if (number) return `${number[1]}/${number[2]}`;
  }
  return '';
}
async function readCard(img) {
  const number = await readNumber(img);
  $('numberInput').value = number;

  let name = '';
  if ($('language').value === 'en') {
    if (!worker) worker = await Tesseract.createWorker('eng');
    const top = (await worker.recognize(cropStrip(img, 0, 0.15))).data.text;
    const skip = ['basic', 'stage', 'trainer', 'evolves', 'from'];
    const words = (top.match(/[A-Za-z'é-]{3,}/g) || [])
      .filter((w) => !skip.includes(w.toLowerCase()));
    name = words[0] || '';
  }
  $('nameInput').value = name;
  return Boolean(number);
}

// Block 5
$('photo').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  $('status').textContent = 'Reading card...';
  try {
    await readCard(await loadImage(file));
    await search();
  } catch (error) {
    console.error(error);
    $('status').textContent = 'Could not read the photo.';
  }
  event.target.value = '';
});

// Block 6
let bank = JSON.parse(localStorage.getItem('cardBank') || '[]');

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

// Block 7
async function translateName(english, lang) {
  const slug = english.toLowerCase()
    .replace(/\s+(ex|gx|v|vmax|vstar)$/, '')
    .replace(/[.']/g, '')
    .replace(/\s+/g, '-');
  const species = await getJson(`${POKE}/${slug}`);
  const match = species.names.find((n) =>
    LANGUAGES[lang].poke.includes(n.language.name.toLowerCase()));
  return match ? match.name : english;
}

function priceQuery(card) {
  const lang = $('language').value;
  if (lang === 'en') return `${card.name} ${card.set.name} ${card.localId}`;
  return `${card.english} ${card.localId} ${LANGUAGES[lang].tag}`;
}
async function findCards() {
  const lang = $('language').value;
  let name = $('nameInput').value.trim();
  typedName = /^[\x00-\x7F]+$/.test(name) ? name : '';
  const [number, total] = $('numberInput').value.split('/').map((n) => parseInt(n, 10));
  if (!name && !number) return [];
  if (name && lang !== 'en' && /^[\x00-\x7F]+$/.test(name)) {
    name = await translateName(name, lang);
  }
  const filter = name ? `name=${encodeURIComponent(name)}` : `localId=${number}`;
  let cards = await getJson(`${api()}/cards?${filter}`);
  if (number) cards = cards.filter((c) => parseInt(c.localId, 10) === number);

  const sets = await getJson(`${api()}/sets`);
  const sizes = {};
  for (const s of sets) sizes[s.id] = s.cardCount?.official;
  for (const c of cards) {
    c.sizeMatches = sizes[c.id.slice(0, c.id.lastIndexOf('-'))] === total;
  }
  return cards.sort((a, b) => b.sizeMatches - a.sizeMatches);
}

async function showPage() {
  const start = page * 10;
  const details = await Promise.all(
    matches.slice(start, start + 10).map((c) => getJson(`${api()}/cards/${c.id}`))
  );
  $('results').replaceChildren();
  for (const card of details) await showCard(await translateCard(card));

  const pages = Math.ceil(matches.length / 10);
  $('pager').hidden = pages < 2;
  $('pageInfo').textContent = ` Page ${page + 1} of ${pages} `;
  $('prevBtn').disabled = page === 0;
  $('nextBtn').disabled = page >= pages - 1;
}
async function search() {
  $('status').textContent = 'Searching...';
  try {
    matches = await findCards();
    page = 0;
    await showPage();
    $('status').textContent = matches.length ? `${matches.length} found.` : 'No match found.';
  } catch (error) {
    console.error(error);
    $('status').textContent = 'Search failed. Check the name, language and connection.';
  }
}

$('searchBtn').addEventListener('click', search);
$('prevBtn').addEventListener('click', () => { page--; showPage(); });
$('nextBtn').addEventListener('click', () => { page++; showPage(); });
// Block 8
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

// Block 9
function saveCard(card, query, condition) {
  bank.push({
    key: Date.now(), name: card.name, set: card.set.name,
    number: card.localId, image: card.image,
    query, condition,
  });
  storeAndShow();
  $('status').textContent = `${card.name} saved.`;
}

function priceLink(query) {
  const link = make('a', 'Check price');
  link.href = `https://www.pricecharting.com/search-products?type=prices&q=${encodeURIComponent(query)}`;
  link.target = '_blank';
  return link;
}

async function showCard(card) {
  const { box, info } = cardBox(card.image);
  const query = await priceQuery(card);

  const condition = make('select');
  for (const c of ['Near mint', 'Played', 'Damaged', 'Graded']) condition.append(make('option', c));

  const save = make('button', 'Save to bank');
  save.addEventListener('click', () => saveCard(card, query, condition.value));

  info.append(make('strong', card.name), make('div', `${card.set.name} · #${card.localId}`),
    condition, save);
  box.append(priceLink(query));
  $('results').append(box);
}

// Block 10
function storeAndShow() {
  localStorage.setItem('cardBank', JSON.stringify(bank));
  $('collection').replaceChildren();
  for (const item of bank) {
    const { box, info } = cardBox(item.image);

    const remove = make('button', 'Remove');
    remove.hidden = true;
    remove.addEventListener('click', () => {
      if (!confirm(`Remove ${item.name}?`)) return;
      bank = bank.filter((other) => other.key !== item.key);
      storeAndShow();
    });

    info.append(make('strong', item.name), make('div', `${item.set} · #${item.number}`),
      make('small', item.condition), remove);
    box.append(priceLink(item.query || `${item.name} ${item.set} ${item.number}`));

    box.addEventListener('click', (event) => {
      if (event.target.closest('a, button')) return;
      remove.hidden = !remove.hidden;
    });
    $('collection').append(box);
  }
  $('count').textContent = bank.length;
}

// Block 11
function stopCamera() {
  if (stream) stream.getTracks().forEach((track) => track.stop());
  stream = null;
  $('camera').hidden = true;
  $('liveBtn').textContent = 'Live scan';
}

function grabFrame(video) {
  const width = Math.min(video.videoWidth, video.videoHeight * 63 / 88);
  const height = width * 88 / 63;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(video,
    (video.videoWidth - width) / 2, (video.videoHeight - height) / 2, width, height,
    0, 0, width, height);
  return canvas;
}

async function scanLoop(session) {
  if (stream !== session) return;
  try {
    const video = $('camera');
    if (video.videoWidth && await readCard(grabFrame(video))) {
      const found = await findCards();
      if (stream !== session) return;
      if (found.length) {
        stopCamera();
        matches = found;
        page = 0;
        const sure = found.filter((c) => c.sizeMatches);
        if (sure.length === 1 && $('language').value === 'en') {
          const card = await translateCard(await getJson(`${api()}/cards/${sure[0].id}`));
          saveCard(card, await priceQuery(card), 'Near mint');
          $('results').replaceChildren();
          $('pager').hidden = true;
        } else {
          await showPage();
          $('status').textContent = 'Pick your card.';
        }
        return;
      }
    }
  } catch (error) {
    console.error(error);
  }
  setTimeout(() => scanLoop(session), 1000);
}

$('liveBtn').addEventListener('click', async () => {
  if (stream) return stopCamera();
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1920 } },
    });
    $('camera').srcObject = stream;
    $('camera').hidden = false;
    $('liveBtn').textContent = 'Stop camera';
    $('status').textContent = 'Fill the red box with your card.';
    scanLoop(stream);
  } catch (error) {
    console.error(error);
    $('status').textContent = 'Camera not available. Check the permission.';
  }
});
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