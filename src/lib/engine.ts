import { addMonths, differenceInMonths, parseISO } from "date-fns";
import type {
  Batch,
  FarmState,
  IrrigationStatus,
  TreeType,
  UUID,
} from "@/lib/domain";

export function ageYearsFromISO(datePlantationISO: string, atISO: string) {
  const months = differenceInMonths(parseISO(atISO), parseISO(datePlantationISO));
  return Math.max(0, months / 12);
}

export function isOpexCategory(categorie: string): boolean {
  return categorie !== "plantation" && categorie !== "equipement";
}

/**
 * Calculates a relative weight for a lot based on its biological maturity.
 * Used for distributing global expenses (like irrigation).
 */
function getLotAllocationWeight(lot: Batch, category: string, hasIrrigatedLots = true): number {
  const now = new Date();
  const plantDate = parseISO(lot.datePlantationISO);
  const age = Math.max(0, now.getFullYear() - plantDate.getFullYear());

  let factor = 1.0;
  if (category === "irrigation") {
    if (hasIrrigatedLots && lot.irrigation === "non_irrigue") return 0;
    if (age < 4) factor = 0.3;      // Jeunes consomment 30%
    else if (age < 8) factor = 0.6;  // Croissance 60%
    else factor = 1.0;              // Adultes 100%
  }
  return lot.nbArbres * factor;
}

function yieldPercentageByAge(ageYears: number, type: TreeType) {
  let pts: Array<[number, number]>;
  const name = (type.nom || "").toLowerCase();
  const isIntensive = type.isIntensive || name.includes("koroneiki") || name.includes("arbequina");

  if (!isIntensive) {
    // Variétés traditionnelles (Chemlali, Chétoui) : entrée en production tardive, pic tardif
    pts = [
      [0, 0],
      [3, 0],       // Rien avant 3 ans
      [4, 0.08],    // 8% à 4 ans
      [5, 0.15],    // 15% à 5 ans
      [6, 0.25],
      [8, 0.50],
      [10, 0.85],
      [12, 1.00],   // Pic à 12 ans
      [40, 1.00],
      [50, 0.90],
    ];
  } else {
    // Variétés intensives (Koroneiki, Arbequina) : entrée très rapide, pic rapide
    pts = [
      [0, 0],
      [2, 0],
      [3, 0.20],    // 20% à 3 ans
      [4, 0.50],    // 50% à 4 ans
      [5, 0.80],
      [6, 0.95],
      [7, 1.00],    // Pic à 7 ans
      [20, 1.00],
      [25, 0.85],
    ];
  }

  const a = Math.max(0, ageYears);
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i]!;
    const [x2, y2] = pts[i + 1]!;
    if (a >= x1 && a <= x2) {
      const t = x2 === x1 ? 0 : (a - x1) / (x2 - x1);
      // Lissage cubique simple pour des transitions douces : 3t^2 - 2t^3
      const smoothT = t * t * (3 - 2 * t);
      return y1 + smoothT * (y2 - y1);
    }
  }
  return pts[pts.length - 1]![1];
}

export function estimatedYieldKgPerTree(args: {
  type: TreeType;
  ageYears: number;
  irrigation: IrrigationStatus;
  growthStatus?: number;
  rainMm?: number;
  stressLevel?: import("./domain").StressLevel;
}) {
  const yieldPct = yieldPercentageByAge(args.ageYears, args.type);
  const scaled = yieldPct * args.type.rendementMaxKgParArbre;
  
  // L'irrigation a un impact énorme en année sèche, ou un impact standard de +30/40%
  let irrigationMultiplier = 0.6;
  if (args.irrigation === "optimal") irrigationMultiplier = 1.0;
  else if (args.irrigation === "normal") irrigationMultiplier = 0.9;
  else if (args.irrigation === "faible") irrigationMultiplier = 0.7;

  // Bonus pluie
  const rain = args.rainMm ?? 300;
  if (args.irrigation === "normal") {
    if (rain >= 400) irrigationMultiplier += 0.05;
  } else if (args.irrigation === "faible") {
    if (rain >= 400) irrigationMultiplier += 0.15;
    else if (rain >= 300) irrigationMultiplier += 0.05;
  } else if (args.irrigation === "non_irrigue") {
    if (rain >= 400) irrigationMultiplier += 0.20; // 0.80 max
    else if (rain >= 300) irrigationMultiplier += 0.10; // 0.70
  }
  
  irrigationMultiplier = Math.min(1.0, irrigationMultiplier);
  
  // Multiplicateur pour l'état de croissance (1-5 étoiles)
  let growthMultiplier = 1.0; // 3 stars
  if (args.growthStatus === 1) growthMultiplier = 0.4;
  if (args.growthStatus === 2) growthMultiplier = 0.7;
  if (args.growthStatus === 4) growthMultiplier = 1.2;
  if (args.growthStatus === 5) growthMultiplier = 1.5;
  
  // Multiplicateur Stress (Impact direct sur la santé de l'arbre)
  let stressMultiplier = 1.0;
  if (args.stressLevel === "moyen") stressMultiplier = 0.7;
  else if (args.stressLevel === "eleve") stressMultiplier = 0.4;

  return Math.max(0, scaled * irrigationMultiplier * growthMultiplier * stressMultiplier);
}

export function batchEstimatedProductionKg(args: {
  batch: Batch;
  type: TreeType;
  atISO: string;
  rainMm?: number;
}) {
  const ageYears = ageYearsFromISO(args.batch.datePlantationISO, args.atISO);
  const perTree = estimatedYieldKgPerTree({
    type: args.type,
    ageYears,
    irrigation: args.batch.irrigation,
    growthStatus: args.batch.etatCroissance,
    rainMm: args.rainMm,
    stressLevel: args.batch.stressLevel,
  });
  return perTree * args.batch.nbArbres;
}

export function sumExpensesTotal(state: FarmState) {
  return state.depenses.reduce((acc, e) => acc + e.montant, 0);
}

export function sumExpensesForBatch(state: FarmState, lotId: UUID) {
  const direct = state.depenses
    .filter((e) => e.lotId === lotId)
    .reduce((acc, e) => acc + e.montant, 0);

  const lot = state.lots.find(l => l.id === lotId);
  if (!lot) return direct;

  const lotDate = new Date(lot.datePlantationISO).getTime();
  const currentTotalTrees = state.lots.reduce((sum, l) => sum + l.nbArbres, 0);

  // Global expenses (lotId is null)
  const shareOfGlobal = state.depenses
    .filter((e) => !e.lotId)
    .reduce((acc, e) => {
      const isDurable = e.categorie === "equipement" || e.categorie === "plantation";
      const expenseDate = new Date(e.dateISO).getTime();
      
      if (isDurable) {
        // Durable items share across ALL current trees (simple count for equipment/plantation)
        if (currentTotalTrees <= 0) return acc;
        const ratio = lot.nbArbres / currentTotalTrees;
        return acc + (e.montant * ratio);
      } else {
        // Punctual items share only across trees EXISTING at that time
        if (expenseDate < lotDate) return acc; // Lot didn't exist yet
        
        const existingLotsAtTime = state.lots.filter(l => new Date(l.datePlantationISO).getTime() <= expenseDate);
        const hasIrrigatedAtTime = existingLotsAtTime.some(l => l.irrigation !== "non_irrigue");
        
        const totalWeightAtTime = existingLotsAtTime.reduce((sum, l) => sum + getLotAllocationWeight(l, e.categorie, hasIrrigatedAtTime), 0);
        const myWeight = getLotAllocationWeight(lot, e.categorie, hasIrrigatedAtTime);
          
        if (totalWeightAtTime <= 0) return acc;
        const ratio = myWeight / totalWeightAtTime;
        return acc + (e.montant * ratio);
      }
    }, 0);

  return direct + shareOfGlobal;
}

export function buildScenarioState(base: FarmState, scenarioId?: UUID) {
  const scenario = base.scenarios.find((s) => s.id === scenarioId);
  if (!scenario) return base;

  const lots = [...base.lots, ...scenario.ajoutLots].map((l) => {
    if (scenario.irrigationOnLotIds.includes(l.id)) {
      return { ...l, irrigation: "optimal" as const };
    }
    if (scenario.irrigationOffLotIds.includes(l.id)) {
      return { ...l, irrigation: "non_irrigue" as const };
    }
    return l;
  });

  return { ...base, lots };
}

