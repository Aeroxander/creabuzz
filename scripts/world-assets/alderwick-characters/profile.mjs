// profile.mjs — the Alderwick recut profile for the original HM-inspired cast.
//
// This is a *recut*, not a new cast: the five original procedural designs
// (Rowan/farmer, Wren/wren, Pip/pip, Bram/bram, Tilly/tilly), their outfits,
// faces, palettes, 15-joint rig and five clips are unchanged. Only the
// post-design proportion fold changes:
//
//   HM default  : bodyScale 0.84  headScale 1.20  (ultra-chibi, 1.26-1.33 m)
//   Alderwick   : bodyScale 1.26  headScale 1.03  (storybook, 1.52-1.62 m)
//
// Everything skinned to Head (head, face, hair, hats, braids, flowers) scales
// about the neck pivot; everything else scales uniformly. No design file, no
// palette entry, no clip key and no material name differs from the HM pack.
//
// Wave clearance and budgets below were measured from the recut GLBs; see
// README.md for the derivation and the measured numbers.

export const ALDERWICK = {
  id: 'alderwick',
  label: 'Alderwick storybook recut',
  proportions: { bodyScale: 1.26, headScale: 1.03 },
  // Jump animates Root scale/rotation, so solve its grounding from the FK
  // slope rather than assuming a Hips-local Y offset lands 1:1 in world Y.
  // (HM default: false, outputs unchanged.)
  exactGrounding: true,
  generator:
    'scripts/world-assets/alderwick-characters/alderwick-characters.mjs (procedural glTF 2.0; Alderwick recut of the original hm-characters designs; no third-party assets)',

  // Recut-aware identity copy for the Alderwick manifest. The outfits, faces,
  // hair and props are exactly the original HM designs; only the "chibi /
  // head-at-a-third-of-height / shortest-and-widest" wording is corrected to
  // describe the recut proportions.
  copy: {
    farmer: {
      description:
        'A cozy original farmer, recut with warmer storybook proportions for Alderwick: wide golden straw hat with a scarlet band and back bow, warm chestnut-brown hair in soft side-swept tufts, cream-white shirt with rolled sleeves, full denim-blue bib overalls with a breast pocket (leaf emblem), brass buttons and back pockets, a red neckerchief, chunky tan-cuffed leather work boots and amber-brown eyes with blush and a small smile.',
      silhouette:
        'Wide drooping straw brim + red bow, round hat-weighted head roughly a quarter of the total 1.58 m height, proportional A-pose arms with mitten hands, broad denim bib and straps, longer baggy trouser legs rolled above chunky work boots. Reads clearly in a 12 m third-person camera.',
    },
    wren: {
      description:
        'A bright original village guide, recut with warmer storybook proportions for Alderwick: auburn hair with side-swept fringe and one thick braid over her shoulder tied with coral ribbon, leaf-green A-line dress with a cream pinafore apron (bib pocket with a daisy, shoulder straps and brass buttons, flared skirt with coral hem trim), puffed cream short sleeves, cream socks and tan-cuffed ankle boots, green eyes with blush, and a wide coral-banded straw hat crowned with a cream daisy and leaves.',
      silhouette:
        'Flared green dress + cream apron bell, long braid on the left shoulder, wide straw brim with a flower, bare forearms and legs, small ankle boots. Softer and slighter than the farmer, clearly a different shape at 12 m.',
    },
    pip: {
      description:
        'A cheerful, round original shopkeeper, recut with warmer storybook proportions for Alderwick: warm red newsboy cap with a teal band and brass button, ginger sideburns and fringe, freckles and a little ginger moustache, teal-blue apron with a cream pocket and hem over a cream shirt with rolled sleeves, a round belly, plum-brown trousers with turned cuffs, brown buckled shoes, and a leather coin pouch on the hip.',
      silhouette:
        'Shortest and roundest of the cast: newsboy cap with a forward peak, round head and belly, big teal apron bell over rust/plum trousers, bare forearms held in a wide A-pose. No hat brim and no beard — unmistakably the merchant at 12 m.',
    },
    bram: {
      description:
        'A warm, towering original elder, recut with warmer storybook proportions for Alderwick: olive tweed flat cap with a small peak and brass button, thick silver-white hair, bushy eyebrows, moustache and a full pointed beard that reaches his chest, a mustard waistcoat with brass buttons and a pocket-watch chain over a cream shirt with rolled sleeves, a red mayoral rosette on the vest, brown trousers tucked into tall tan-cuffed leather boots, and soft grey-blue eyes with blush.',
      silhouette:
        'Tallest and broadest of the cast: flat tweed cap, full white beard, mustard vest with a brass chain and red rosette, rolled shirt sleeves and tall cuffed boots. Beard, vest and cap set him apart from the farmer at 12 m.',
    },
    tilly: {
      description:
        'A sunny original gardener, recut with warmer storybook proportions for Alderwick: wide golden straw sun hat with a coral band and a big ten-petal sunflower with leaves, copper twin braids tied with coral ribbons, freckles and a closed smile, sunflower-yellow blouse with rolled sleeves, moss-green bib overalls (leaf-emblem pocket, brass buttons, back pockets, turned cuffs), a warm brown canvas waist apron with cream hem trim, a pocket with a little carrot and a wooden trowel, and chunky tan-cuffed work boots.',
      silhouette:
        'Twin copper braids either side of the face, a wide straw brim with a large sunflower, yellow sleeves above moss-green overalls and a brown waist apron flaring over the knees, chunky boots. The yellow/green/brown gardener palette and twin braids separate her from Wren (green dress, cream apron, one side braid) at 12 m.',
    },
  },

  // Head-weighted geometry span (head, face, hair, headwear, plus the Head-
  // weighted braids/beard) as a fraction of total height. HM measured 51.7%
  // (farmer), 66.9% (wren), 50.8% (pip), 66.8% (bram), 65.5% (tilly); the recut
  // measures 37.0 / 48.0 / 36.2 / 47.0 / 47.1%, so each character gets its own
  // guard band around the recut value. The bare head sphere diameter is
  // 25.5-26.9% of height (HM: ~35-36%).
  headWeightedRange: {
    farmer: [0.35, 0.39],
    wren: [0.46, 0.5],
    pip: [0.34, 0.38],
    bram: [0.45, 0.49],
    tilly: [0.45, 0.49],
  },
  bareHeadRange: [0.24, 0.28],

  // Raised Use-wave hand clearance, mapped through the recut fold from the
  // headwear outlines in designs/*.mjs:
  //   r      = widest horizontal radius of that character's hat/cap, in metres
  //            (straw brimR, or cap band/peak extent) after headScale;
  //   brimY  = lowest brim/peak/base edge of the headwear, in metres, after
  //            the fold.
  // The built-in FK audit requires the raised hand at Use keys 3 and 4 to be
  // outside radius r at headwear height, or at least 10 cm below brimY.
  waveClear: {
    farmer: { r: 0.356, brimY: 1.379 },
    wren: { r: 0.346, brimY: 1.336 },
    pip: { r: 0.27, brimY: 1.386 },
    bram: { r: 0.28, brimY: 1.479 },
    tilly: { r: 0.351, brimY: 1.315 },
  },

  // Measured recut bounds with a small guard band. Bytes/triangle ceilings are
  // unchanged from the HM pack (same geometry, only positions differ).
  budgets: {
    farmer: { bytes: 1_500_000, triangles: 15_000, height: [1.52, 1.63], width: [0.96, 1.07], depth: [0.64, 0.76] },
    wren: { bytes: 1_600_000, triangles: 16_000, height: [1.49, 1.59], width: [0.88, 1.0], depth: [0.63, 0.74] },
    pip: { bytes: 1_600_000, triangles: 16_000, height: [1.47, 1.57], width: [0.99, 1.12], depth: [0.54, 0.66] },
    bram: { bytes: 1_700_000, triangles: 17_000, height: [1.56, 1.67], width: [1.07, 1.19], depth: [0.48, 0.59] },
    tilly: { bytes: 1_600_000, triangles: 16_000, height: [1.47, 1.58], width: [0.88, 1.0], depth: [0.64, 0.75] },
  },
};
