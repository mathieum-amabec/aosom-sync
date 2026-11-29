// <g:material> from the supplier's own material field (Turso `products.material`, e.g.
// "Engineered Wood/Metal"). This is the supplier's declared material, not an inference
// from copy, so it is safe to state. Every part must be in the dictionary: one unknown
// part ⇒ no material at all (an omitted attribute beats a half-translated claim).

const DICT: Record<string, { fr: string; en: string }> = {
  "engineered wood": { fr: "Bois d'ingénierie", en: "Engineered wood" },
  "metal": { fr: "Métal", en: "Metal" },
  "polyester": { fr: "Polyester", en: "Polyester" },
  "polyester fabric": { fr: "Tissu de polyester", en: "Polyester fabric" },
  "polyester cloth": { fr: "Tissu de polyester", en: "Polyester fabric" },
  "polyester fibre": { fr: "Fibre de polyester", en: "Polyester fibre" },
  "plastic": { fr: "Plastique", en: "Plastic" },
  "steel": { fr: "Acier", en: "Steel" },
  "steel frame": { fr: "Acier", en: "Steel" },
  "steel tube": { fr: "Acier", en: "Steel" },
  "steel pipe": { fr: "Acier", en: "Steel" },
  "alloy steel": { fr: "Acier allié", en: "Alloy steel" },
  "carbon steel": { fr: "Acier au carbone", en: "Carbon steel" },
  "stainless steel": { fr: "Acier inoxydable", en: "Stainless steel" },
  "galvanized steel": { fr: "Acier galvanisé", en: "Galvanized steel" },
  "galvanised steel": { fr: "Acier galvanisé", en: "Galvanized steel" },
  "galvanized steel tube": { fr: "Acier galvanisé", en: "Galvanized steel" },
  "galvanized metal": { fr: "Métal galvanisé", en: "Galvanized metal" },
  "galvanised metal": { fr: "Métal galvanisé", en: "Galvanized metal" },
  "polypropylene": { fr: "Polypropylène", en: "Polypropylene" },
  "pp": { fr: "Polypropylène", en: "Polypropylene" },
  "aluminum": { fr: "Aluminium", en: "Aluminum" },
  "aluminium": { fr: "Aluminium", en: "Aluminum" },
  "aluminum alloy": { fr: "Alliage d'aluminium", en: "Aluminum alloy" },
  "aluminium alloy": { fr: "Alliage d'aluminium", en: "Aluminum alloy" },
  "wood": { fr: "Bois", en: "Wood" },
  "solid wood": { fr: "Bois massif", en: "Solid wood" },
  "faux leather": { fr: "Similicuir", en: "Faux leather" },
  "pu leather": { fr: "Similicuir", en: "Faux leather" },
  "pu": { fr: "Polyuréthane", en: "Polyurethane" },
  "polyurethane": { fr: "Polyuréthane", en: "Polyurethane" },
  "leather": { fr: "Cuir", en: "Leather" },
  "linen": { fr: "Lin", en: "Linen" },
  "linen fabric": { fr: "Tissu de lin", en: "Linen fabric" },
  "polyethylene": { fr: "Polyéthylène", en: "Polyethylene" },
  "pe": { fr: "Polyéthylène", en: "Polyethylene" },
  "high density polyethylene": { fr: "Polyéthylène haute densité", en: "High-density polyethylene" },
  "hdpe": { fr: "Polyéthylène haute densité", en: "High-density polyethylene" },
  "pe rattan": { fr: "Rotin synthétique", en: "PE rattan" },
  "pe wicker": { fr: "Osier synthétique", en: "PE wicker" },
  "rattan": { fr: "Rotin", en: "Rattan" },
  "sisal": { fr: "Sisal", en: "Sisal" },
  "fir": { fr: "Sapin", en: "Fir" },
  "fir wood": { fr: "Bois de sapin", en: "Fir wood" },
  "firwood": { fr: "Bois de sapin", en: "Fir wood" },
  "pine": { fr: "Pin", en: "Pine" },
  "pine wood": { fr: "Bois de pin", en: "Pine wood" },
  "pinewood": { fr: "Bois de pin", en: "Pine wood" },
  "mdf": { fr: "MDF", en: "MDF" },
  "particleboard": { fr: "Panneau de particules", en: "Particleboard" },
  "particle board": { fr: "Panneau de particules", en: "Particleboard" },
  "plywood": { fr: "Contreplaqué", en: "Plywood" },
  "melamine": { fr: "Mélamine", en: "Melamine" },
  "velvet": { fr: "Velours", en: "Velvet" },
  "velvet fabric": { fr: "Velours", en: "Velvet" },
  "corduroy": { fr: "Velours côtelé", en: "Corduroy" },
  "chenille": { fr: "Chenille", en: "Chenille" },
  "tempered glass": { fr: "Verre trempé", en: "Tempered glass" },
  "glass": { fr: "Verre", en: "Glass" },
  "acrylonitrile butadiene styrene": { fr: "Plastique ABS", en: "ABS plastic" },
  "abs": { fr: "Plastique ABS", en: "ABS plastic" },
  "abs plastic": { fr: "Plastique ABS", en: "ABS plastic" },
  "polyvinyl chloride": { fr: "PVC", en: "PVC" },
  "pvc": { fr: "PVC", en: "PVC" },
  "mesh": { fr: "Maille", en: "Mesh" },
  "mesh fabric": { fr: "Tissu en maille", en: "Mesh fabric" },
  "rubberwood": { fr: "Bois d'hévéa", en: "Rubberwood" },
  "rubber wood": { fr: "Bois d'hévéa", en: "Rubberwood" },
  "foam": { fr: "Mousse", en: "Foam" },
  "memory foam": { fr: "Mousse à mémoire de forme", en: "Memory foam" },
  "sponge": { fr: "Mousse", en: "Foam" },
  "iron": { fr: "Fer", en: "Iron" },
  "cast iron": { fr: "Fonte", en: "Cast iron" },
  "nylon": { fr: "Nylon", en: "Nylon" },
  "acrylic": { fr: "Acrylique", en: "Acrylic" },
  "rubber": { fr: "Caoutchouc", en: "Rubber" },
  "bamboo": { fr: "Bambou", en: "Bamboo" },
  "plush": { fr: "Peluche", en: "Plush" },
  "fabric": { fr: "Tissu", en: "Fabric" },
  "oxford": { fr: "Tissu Oxford", en: "Oxford fabric" },
  "oxford cloth": { fr: "Tissu Oxford", en: "Oxford fabric" },
  "oxford fabric": { fr: "Tissu Oxford", en: "Oxford fabric" },
  "resin": { fr: "Résine", en: "Resin" },
  "paper": { fr: "Papier", en: "Paper" },
  "cement": { fr: "Ciment", en: "Cement" },
  "concrete": { fr: "Béton", en: "Concrete" },
  "non-woven fabric": { fr: "Tissu non tissé", en: "Non-woven fabric" },
  "beech": { fr: "Hêtre", en: "Beech" },
  "beech wood": { fr: "Bois de hêtre", en: "Beech wood" },
  "beechwood": { fr: "Bois de hêtre", en: "Beech wood" },
  "polystyrene": { fr: "Polystyrène", en: "Polystyrene" },
  "cotton": { fr: "Coton", en: "Cotton" },
  "fiberglass": { fr: "Fibre de verre", en: "Fiberglass" },
  "fibreglass": { fr: "Fibre de verre", en: "Fiberglass" },
  "polycarbonate": { fr: "Polycarbonate", en: "Polycarbonate" },
  "pc": { fr: "Polycarbonate", en: "Polycarbonate" },
  "poplar wood": { fr: "Bois de peuplier", en: "Poplar wood" },
  "poplar": { fr: "Peuplier", en: "Poplar" },
  "paulownia wood": { fr: "Bois de paulownia", en: "Paulownia wood" },
  "eucalyptus wood": { fr: "Bois d'eucalyptus", en: "Eucalyptus wood" },
  "eucalyptus": { fr: "Eucalyptus", en: "Eucalyptus" },
  "birch": { fr: "Bouleau", en: "Birch" },
  "birch wood": { fr: "Bois de bouleau", en: "Birch wood" },
  "acacia": { fr: "Acacia", en: "Acacia" },
  "felt": { fr: "Feutre", en: "Felt" },
  "jute": { fr: "Jute", en: "Jute" },
  "boucle": { fr: "Bouclette", en: "Bouclé" },
  "copper": { fr: "Cuivre", en: "Copper" },
  "porcelain": { fr: "Porcelaine", en: "Porcelain" },
  "vinyl": { fr: "Vinyle", en: "Vinyl" },
  "canvas": { fr: "Toile", en: "Canvas" },
  "stone": { fr: "Pierre", en: "Stone" },
  "faux fur": { fr: "Fausse fourrure", en: "Faux fur" },
  "eva": { fr: "EVA", en: "EVA" },
  "ethylene vinyl acetate": { fr: "EVA", en: "EVA" },
  "polyethylene vinyl acetate": { fr: "EVA", en: "EVA" },
};

function parts(raw: string): string[] {
  return raw
    .split(/\s*[\/,&+;；]\s*|\s+and\s+/i)
    .map((t) => t.replace(/\(.*?\)|（.*?）/g, "").trim().toLowerCase())
    .filter(Boolean);
}

/** Supplier material → feed value in the feed's language, or null when any part is unknown. */
export function feedMaterial(raw: string | null | undefined, lang: "fr" | "en"): string | null {
  if (!raw || !raw.trim()) return null;
  const out: string[] = [];
  for (const p of parts(raw)) {
    const hit = DICT[p];
    if (!hit) return null;
    const v = hit[lang];
    if (!out.includes(v)) out.push(v);
  }
  if (out.length === 0) return null;
  return out.slice(0, 3).join("/");
}
