// Landing-page markup structure observed on the live PLNT pages on 20 Dec 2026 (Luxana page data
// form.luxana.app/api/order-forms/slug/<host>, field data.html_preset_content). Slot order, slot names, the
// toast/hero containers and the hero file names are as observed; the full 60-75 KB pages are not copied here.
// The four hero file names are the real ones; other file names are placeholders with the observed slot names.
const CDN = "https://cdn.luxana.app/builder/42cea876-b5d8-4e8b-85ec-ed019aad5d44/6e5b64c8-5b7c-439d-aa13-8d1c5e8ec714/";
function img(file, slot) {
  const raw = encodeURIComponent(`<lmnimg file="${slot}" ratio="1:1" alt="">`);
  return `<img data-lmnslot="img" data-lmnraw="${raw}" src="${CDN}${file}" alt="" style="width:100%;aspect-ratio:1/1" loading="lazy">`;
}
const STYLE = "<style>" + ".tsm-a{display:flex;gap:8px}".repeat(1300) + "</style>";
function toast(items) {
  return `<div class="tsm-al" role="status"><span class="tsm-al-ic">${items.map(([file, slot, set]) => `<span class="tsm-al-img" data-set="${set}">${img(file, slot)}</span>`).join("")}</span><div class="tsm-al-txt">🎉 Diskaun Berjaya Digunakan!</div></div>`;
}
function hero(file, slot) { return `<section class="tsm-hero"><h1>Headline</h1><div class="tsm-heroimg tsm-img"><div>${img(file, slot)}</div></div></section>`; }
function rest(files) { return files.map(([file, slot]) => `<section class="tsm-sec"><div class="tsm-img"><div>${img(file, slot)}</div></div></section>`).join(""); }

export const LIVE_PAGES = {
  "toothachespray.kedaisini.com": {
    hero: "b0f058f96cfc4980-plnt-south-moon-spray-sakit-gigi-8.webp",
    html: STYLE + toast([["883d9a8aca829b2e-plnt-south-moon-spray-sakit-gigi-15.webp", "pakej-jimat.png", "Set Jimat"], ["e20c852f530c1498-plnt-south-moon-spray-sakit-gigi-14.webp", "pakej-trial.png", "Set Trial"]]) +
      hero("b0f058f96cfc4980-plnt-south-moon-spray-sakit-gigi-8.webp", "hero.png") +
      rest([["011908d50e47d9d1-plnt-south-moon-spray-sakit-gigi-1.webp", "masalah-1.png"], ["42dd7192db239ae7-plnt-south-moon-spray-sakit-gigi-2.webp", "masalah-2.png"], ["c3ac261ff9ba9f82-plnt-south-moon-spray-sakit-gigi-3.webp", "masalah-3.png"], ["p0000000000000a1-plnt-south-moon-spray-sakit-gigi-4.webp", "punca.png"], ["p0000000000000a2-plnt-south-moon-spray-sakit-gigi-5.webp", "produk.png"]])
  },
  "kerepekngaku.kedaisini.com": {
    hero: "660e2398e559abc1-plnt-kerepek-ubi-ngaku-1.webp",
    html: STYLE + toast([["p0000000000000b1-plnt-kerepek-ubi-ngaku-11.webp", "pakej-jimat.png", "Set Jimat"], ["p0000000000000b2-plnt-kerepek-ubi-ngaku-12.webp", "pakej-trial.png", "Set Trial"]]) +
      hero("660e2398e559abc1-plnt-kerepek-ubi-ngaku-1.webp", "hero.png") +
      rest([["p0000000000000b3-plnt-kerepek-ubi-ngaku-2.webp", "ubi-segar.png"], ["p0000000000000b4-plnt-kerepek-ubi-ngaku-3.webp", "momen-kerja.png"], ["p0000000000000b5-plnt-kerepek-ubi-ngaku-4.webp", "momen-tv.png"], ["p0000000000000b6-plnt-kerepek-ubi-ngaku-5.webp", "momen-petang.png"], ["p0000000000000b7-plnt-kerepek-ubi-ngaku-6.webp", "momen-lepak.png"]])
  },
  "purehairtonic.kedaisini.com": {
    hero: "d803fe7604db8f57-plnt-pure-hair-tonic-7.webp",
    html: STYLE + toast([["p0000000000000c1-plnt-pure-hair-tonic-11.webp", "alert-set-combo.jpg", "Set Combo"], ["p0000000000000c2-plnt-pure-hair-tonic-12.webp", "alert-set-jimat.jpg", "Set Jimat"], ["p0000000000000c3-plnt-pure-hair-tonic-13.webp", "alert-set-trial.jpg", "Set Trial"]]) +
      hero("d803fe7604db8f57-plnt-pure-hair-tonic-7.webp", "hero.jpg") +
      rest([["p0000000000000c4-plnt-pure-hair-tonic-1.webp", "masalah-1.jpg"], ["p0000000000000c5-plnt-pure-hair-tonic-2.webp", "masalah-2.jpg"], ["p0000000000000c6-plnt-pure-hair-tonic-3.webp", "masalah-3.jpg"], ["p0000000000000c7-plnt-pure-hair-tonic-4.webp", "produk.jpg"]])
  },
  "kunyitgummies.kedaisini.com": {
    hero: "ccde65e4df3a76e1-plnt-kunyit-gummies-7.webp",
    html: STYLE + toast([["p0000000000000d1-plnt-careleaf-turmeric-gummies-11.webp", "pakej-combo.png", "Set Combo"], ["p0000000000000d2-plnt-careleaf-turmeric-gummies-12.webp", "pakej-jimat.png", "Set Jimat"], ["p0000000000000d3-plnt-careleaf-turmeric-gummies-13.webp", "pakej-trial.png", "Set Trial"]]) +
      hero("ccde65e4df3a76e1-plnt-kunyit-gummies-7.webp", "hero.png") +
      rest([["p0000000000000d4-plnt-careleaf-turmeric-gummies-1.webp", "masalah-1.png"], ["p0000000000000d5-plnt-careleaf-turmeric-gummies-2.webp", "masalah-2.png"], ["p0000000000000d6-plnt-careleaf-turmeric-gummies-3.webp", "masalah-3.png"], ["p0000000000000d7-plnt-careleaf-turmeric-gummies-4.webp", "punca.png"]])
  }
};
