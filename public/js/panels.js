/* AVTOOLS shared LED panel data, used by led.html and testpattern.html */
(function(){
"use strict";
// [label, w mm, h mm, px w, px h, kg, max W]
var PANELS=[
 ["500 × 500 mm · 1.9 mm (256 × 256)",500,500,256,256,7.5,180],
 ["500 × 500 mm · 2.6 mm (192 × 192)",500,500,192,192,7.5,180],
 ["500 × 1000 mm · 2.6 mm (192 × 384)",500,1000,192,384,13.5,360],
 ["500 × 500 mm · 2.9 mm (168 × 168)",500,500,168,168,7.5,190],
 ["500 × 1000 mm · 2.9 mm (168 × 336)",500,1000,168,336,13.5,380],
 ["500 × 500 mm · 3.9 mm (128 × 128)",500,500,128,128,7.5,180],
 ["500 × 1000 mm · 3.9 mm (128 × 256)",500,1000,128,256,13.5,360],
 ["600 × 337.5 mm · 1.56 mm (384 × 216)",600,337.5,384,216,6,120],
 ["960 × 960 mm · 6 mm outdoor (160 × 160)",960,960,160,160,30,800],
 ["Custom",0,0,0,0,0,0]
];
// Manufacturer panels: figures from each maker's published datasheet (linked in SRC).
// [brand, model, w mm, h mm, px w, px h, kg, max W, avg W, source key, published pitch if it differs from w/px]
// Absen lists power per m², converted here to per panel (W/m² × panel area).
var SRC={
 bp2:"https://www.roevisual.com/uploads/files/Product File/Black Pearl/bp2v2-brochure-en-feb.-3-2024.pdf",
 bp3:"https://www.roevisual.com/uploads/assets/uploads/bp-brochure-preview-mar-29-2022.pdf",
 bo:"https://www.roevisual.com/uploads/Images/Products/Black Onyx/bo-specs.pdf",
 ruby:"https://www.roevisual.com/uploads/files/Product File/ruby-brochure-1.5-2.3-2.6-eu-lr-vjul2022.pdf",
 ruby19:"https://www.roevisual.com/uploads/assets/uploads/ruby-all-specification-1.pdf",
 cb:"https://www.roevisual.com/uploads/files/Product File/CB MKⅡ/cb-mkll-specifications-jan-13-2023.pdf",
 cb5l:"https://www.roevisual.com/uploads/files/Product File/CB MKⅡ/cb5l-mkll-brochure-feb-19-2024.pdf",
 v8t:"https://www.roevisual.com/uploads/files/Product File/Vanish/vanish-brochure-jan-26-2024.pdf",
 bm4:"https://www.roevisual.com/uploads/Images/Products/Black Marble/black-marble-4-brochure-8-mar-2021.pdf",
 absen:"https://fullcompass.com/common/files/86826-PL29V10specsheet.pdf",
 dbmk2:"https://www.infiled.com/products-infiled/il-rss-irdb2-6-mk2/",
 dbpro:"https://www.infiled.com/products-infiled/il-rss-irdbmk2-2-6-pro/",
 dbult:"https://www.infiled.com/products-infiled/il-rss-irdb2-6mk2-ultra-mt2/",
 x2:"https://www.gseav.com/infiled/",
 upad4:"https://www.unilumin.com/media/upload/UpadIV.pdf",
 upad3:"https://trinity-led.squarespace.com/s/UPAD-III-specs.pdf",
 cli:"https://res.cloudinary.com/iwh/image/upload/q_auto,g_center/assets/1/26/Planar_CLI2.6_Data_Sheet.pdf"
};
var MFR=[
 ["ROE Visual","Black Pearl BP2V2",500,500,176,176,9.35,190,95,"bp2"],
 ["ROE Visual","Black Pearl BP3",500,500,128,128,8.7,170,85,"bp3"],
 ["ROE Visual","Black Onyx BO2",500,500,176,176,9.35,160,80,"bo"],
 ["ROE Visual","Black Onyx BO3",500,500,144,144,9.35,170,85,"bo"],
 ["ROE Visual","Ruby RB1.5",500,500,320,320,8.16,210,105,"ruby"],
 ["ROE Visual","Ruby RB1.9B",500,500,256,256,8.8,160,80,"ruby19"],
 ["ROE Visual","Ruby RB2.3",500,500,216,216,8.16,180,90,"ruby"],
 ["ROE Visual","Ruby RB2.6",500,500,192,192,7.56,180,90,"ruby"],
 ["ROE Visual","Carbon CB3 MKII",600,1200,160,320,14,600,300,"cb"],
 ["ROE Visual","Carbon CB5 MKII",600,1200,104,208,12.2,480,240,"cb"],
 ["ROE Visual","Carbon CB5L MKII",600,1200,104,208,11.55,400,200,"cb5l"],
 ["ROE Visual","Carbon CB8 MKII",600,1200,72,144,11,530,260,"cb"],
 ["ROE Visual","Vanish V8T (transparent)",1000,1000,112,112,18,480,240,"v8t"],
 ["ROE Visual","Black Marble BM4 Matte (floor)",609.6,609.6,128,128,16,280,140,"bm4"],
 ["Absen","PL1.9 Pro V10",500,500,256,256,9,180,60,"absen"],
 ["Absen","PL2.5 Pro V10",500,500,200,200,8.8,170,58,"absen"],
 ["Absen","PL2.9 V10",500,500,168,168,8,135,45,"absen",2.97],
 ["Absen","PL2.9 XL V10",500,1000,168,336,12.6,270,90,"absen",2.97],
 ["Absen","PL3.9 V10",500,500,128,128,7.7,135,45,"absen",3.9],
 ["Absen","PL3.9 XL V10",500,1000,128,256,12.6,270,90,"absen",3.9],
 ["Absen","PL3.9 Pro V10",500,500,128,128,8.4,170,58,"absen",3.9],
 ["Absen","PL3.9 Pro XL V10",500,1000,128,256,13.7,340,115,"absen",3.9],
 ["Absen","PL4.8 Pro V10",500,500,104,104,8.1,180,60,"absen",4.8],
 ["Absen","PL4.8 Pro XL V10",500,1000,104,208,13.7,360,120,"absen",4.8],
 ["INFiLED","DBmk2 2.6",500,500,192,192,8.4,180,60,"dbmk2"],
 ["INFiLED","DBmk2 2.6 Pro",500,500,192,192,8,150,50,"dbpro"],
 ["INFiLED","DBmk2 2.6 Ultra MT2",500,500,192,192,7.8,140,48,"dbult"],
 ["INFiLED","XII 2.6",500,500,192,192,7.9,180,60,"x2"],
 ["Unilumin","Upad IV 1.9",500,500,256,256,6.3,150,50,"upad4"],
 ["Unilumin","Upad IV 2.6",500,500,192,192,6.3,120,40,"upad4"],
 ["Unilumin","Upad III 2.6",500,500,192,192,9,120,40,"upad3"],
 ["Planar / Leyard","CarbonLight CLI2.6 (single PSU)",500,500,192,192,3.8,150,75,"cli"]
];
window.AVPANELS={PANELS:PANELS,SRC:SRC,MFR:MFR};
})();
