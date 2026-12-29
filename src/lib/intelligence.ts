import { FarmState, UUID, Batch, ExpenseCategory, YieldRecord } from "@/lib/domain";
import { batchEstimatedProductionKg, isOpexCategory } from "@/lib/engine";

export type HealthScore = {
  total: number; // 0 - 100
  label: string; // "Critique", "Moyen", "Stable", "Excellent"
  colorClass: string;
  weakestPillar: string;
  breakdown: {
    yield: number; // /100
    water: number; // /100
    financial: number; // /100
    stress: number; // /100
  };
};

export type LotForecast = {
  seasonYear: number;
  yieldKg: number;
  costDt: number;
  profitDt: number;
  confidence: "Faible" | "Moyenne" | "Élevée";
  risks: string[];
};

/**
 * Returns the forecast target harvest year.
 * Once December begins, the current year's harvest is underway/closing,
 * so forecasts roll forward to the next year's harvest.
 */
export function getForecastSeasonYear(now: Date = new Date()): number {
  return now.getMonth() >= 11 ? now.getFullYear() + 1 : now.getFullYear();
}

export function getSeasonStatus(
  year: number,
  now: Date = new Date()
): "passee" | "en_cours" | "prochaine" | "future" {
  const currentYear = now.getFullYear();
  const forecastYear = getForecastSeasonYear(now);
  if (year < currentYear) return "passee";
  if (year === currentYear) return "en_cours";
  if (year === forecastYear) return "prochaine";
  return "future";
}

/**
 * Helper to clamp values between 0 and 100
 */
const clamp = (val: number) => {
  if (isNaN(val)) return 0;
  return Math.max(0, Math.min(100, Math.round(val)));
};

/**
 * Calculates a weight for a lot based on tree count and age-based consumption factors.
 * Especially useful for Irrigation where young trees consume less.
 */
function getLotResourceWeight(lot: Batch, category?: ExpenseCategory, hasIrrigatedLots = true): number {
  const currentYear = new Date().getFullYear();
  const plantYear = new Date(lot.datePlantationISO).getFullYear();
  const age = Math.max(0, currentYear - plantYear);

  let factor = 1.0;
  // Irrigation smart weighting: non-irrigated lots consume 0 water/energy when irrigated lots exist
  if (category === "irrigation") {
    if (hasIrrigatedLots && lot.irrigation === "non_irrigue") return 0;
    if (age < 4) factor = 0.3;      // Jeunes (1-3 ans)
    else if (age < 8) factor = 0.6;  // Moyens (4-7 ans)
    else factor = 1.0;              // Adultes (8+)
  }
  
  return lot.nbArbres * factor;
}

/**
 * Aggregates individual harvest records for a lot into annual totals.
 * Multiple deliveries during the same year are summed so health scores,
 * calibration, and alternance detection operate on full-season totals.
 */
function aggregateYieldsByYear(yields: YieldRecord[]) {
  const byYear = new Map<number, { year: number; totalKg: number; latestDateISO: string; count: number }>();
  for (const record of yields) {
    const year = Number(record.dateISO.slice(0, 4));
    if (!Number.isFinite(year) || record.quantiteKg < 0) continue;
    const existing = byYear.get(year);
    if (existing) {
      existing.totalKg += record.quantiteKg;
      existing.count += 1;
      if (record.dateISO > existing.latestDateISO) {
        existing.latestDateISO = record.dateISO;
      }
    } else {
      byYear.set(year, {
        year,
        totalKg: record.quantiteKg,
        latestDateISO: record.dateISO,
        count: 1,
      });
    }
  }
  return Array.from(byYear.values()).sort((a, b) => b.year - a.year);
}

/**
 * 1. Farm Health Score (Unified Intelligence Index)
 */
export function computeLotHealth(state: FarmState, lotId: UUID, rainMm?: number): HealthScore {
  const lot = state.lots.find((l) => l.id === lotId);
  const type = state.types.find((t) => t.id === lot?.typeId);
  if (!lot || !type) return fallbackHealth();

  const nowISO = new Date().toISOString();
  const effectiveRain = rainMm ?? state.settings.pluviometrieAnnuelleMm;

  // --- 1. Yield Performance (35%) ---
  // Compares estimated or latest full-year actual yield against age-adjusted potential
  const estimatedYield = batchEstimatedProductionKg({ batch: lot, type, atISO: nowISO, rainMm: effectiveRain });
  const theoreticalMax = lot.nbArbres * type.rendementMaxKgParArbre;
  let yieldScore = theoreticalMax > 0 ? (estimatedYield / theoreticalMax) * 100 : 0;

  const annualYields = aggregateYieldsByYear(state.yields.filter(y => y.lotId === lotId));
  const latestYear = annualYields[0];
  if (latestYear && latestYear.year >= new Date().getFullYear() - 1) {
    const modelAtHarvest = batchEstimatedProductionKg({
      batch: lot,
      type,
      atISO: `${latestYear.year}-11-01T00:00:00.000Z`,
      rainMm: effectiveRain,
    });
    if (modelAtHarvest > 0) {
      yieldScore = (latestYear.totalKg / modelAtHarvest) * 100;
    } else if (theoreticalMax > 0) {
      yieldScore = (latestYear.totalKg / theoreticalMax) * 100;
    }
  }
  // If lot is very young (age < 3), score shouldn't be 0, it should just be neutral 100 because it's growing perfectly if stars are 3+
  const growth = lot.etatCroissance ?? 3;
  if (estimatedYield === 0 && (!latestYear || latestYear.totalKg === 0) && growth >= 3) {
    yieldScore = 80 + (growth - 3) * 10;
  }
  yieldScore = clamp(yieldScore);

  // --- 2. Water Efficiency (25%) ---
  let waterScore = 50;
  const rain = rainMm ?? state.settings.pluviometrieAnnuelleMm ?? 300;

  if (lot.irrigation === "optimal") {
    waterScore = 100;
  } else if (lot.irrigation === "normal") {
    waterScore = 80;
    if (rain >= 400) waterScore += 20;
    else if (rain >= 300) waterScore += 10;
  } else if (lot.irrigation === "faible") {
    waterScore = 50;
    if (rain >= 400) waterScore += 30;
    else if (rain >= 300) waterScore += 20;
    else if (rain >= 200) waterScore += 10;
  } else if (lot.irrigation === "non_irrigue") {
    if (rain >= 400) waterScore = 90;
    else if (rain >= 300) waterScore = 70;
    else waterScore = 40;
  }
  waterScore = clamp(waterScore);

  // --- 3. Financial Efficiency (25%) ---
  // Compare annual estimated revenue against last-12-month recurring OPEX (excluding CAPEX)
  const oneYearAgoDate = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const hasIrrigatedLots = state.lots.some((l) => l.irrigation !== "non_irrigue");
  const annualDirectCost = state.depenses
    .filter((e) => e.lotId === lotId && e.dateISO >= oneYearAgoDate && isOpexCategory(e.categorie))
    .reduce((sum, e) => sum + e.montant, 0);
  let annualAllocatedGlobal = 0;
  state.depenses
    .filter((e) => !e.lotId && e.dateISO >= oneYearAgoDate && isOpexCategory(e.categorie))
    .forEach((exp) => {
      const totalWeight = state.lots.reduce(
        (acc, l) => acc + getLotResourceWeight(l, exp.categorie as ExpenseCategory, hasIrrigatedLots),
        0
      );
      const myWeight = getLotResourceWeight(lot, exp.categorie as ExpenseCategory, hasIrrigatedLots);
      annualAllocatedGlobal += totalWeight > 0 ? exp.montant * (myWeight / totalWeight) : 0;
    });
  const currentCost = annualDirectCost + annualAllocatedGlobal;
  const pricePerKg = Math.max(0, state.settings.prixKgOlives || 0);
  const revenue = estimatedYield * pricePerKg;
  let finScore = 50;
  if (revenue > 0 && currentCost > 0) {
    const ratio = (revenue - currentCost) / Math.max(revenue, currentCost);
    finScore = 50 + (ratio * 50);
  } else if (revenue > 0 && currentCost === 0) {
    finScore = 100;
  } else if (revenue === 0 && currentCost > 0) {
    finScore = 20;
  } else {
    finScore = 80;
  }
  finScore = clamp(finScore);



  // --- 4. Environmental Stress (15%) ---
  const lotTreatments = state.treatments.filter(t => t.lotId === lotId);
  let stressScore = 100;
  if (lot.stressLevel === "moyen") stressScore = 60;
  else if (lot.stressLevel === "eleve") stressScore = 30;
  
  const nowTime = Date.now();
  lotTreatments.forEach(t => {
    const treatTime = new Date(t.dateISO).getTime();
    const daysAgo = (nowTime - treatTime) / (1000 * 60 * 60 * 24);
    
    // On ne pénalise que les traitements récents (maladies actives ou récentes)
    if (daysAgo <= 365) {
      stressScore -= 15; // Grosse pénalité pour maladie dans l'année
    } else if (daysAgo <= 730) {
      stressScore -= 5;  // Légère pénalité résiduelle (1 à 2 ans)
    }
  });

  // Growth state no longer affects stress (stars only affect yield production)

  stressScore = clamp(stressScore);

  // --- Total Calculation ---
  const total = clamp(
    (yieldScore * 0.35) +
    (waterScore * 0.25) +
    (finScore * 0.25) +
    (stressScore * 0.15)
  );

  // Find weakest pillar
  const pillars = {
    Rendement: yieldScore,
    Eau: waterScore,
    Finances: finScore,
    Santé: stressScore
  };
  const weakestPillar = Object.entries(pillars).sort((a, b) => a[1] - b[1])[0]![0];

  let label = "Excellent";
  let colorClass = "text-success";
  if (total < 40) { label = "Critique"; colorClass = "text-danger"; }
  else if (total < 60) { label = "Moyen"; colorClass = "text-warning"; }
  else if (total < 80) { label = "Stable"; colorClass = "text-primary"; }

  return {
    total,
    label,
    colorClass,
    weakestPillar,
    breakdown: {
      yield: yieldScore,
      water: waterScore,
      financial: finScore,
      stress: stressScore,
    }
  };
}

function fallbackHealth(): HealthScore {
  return {
    total: 0, label: "Inconnu", colorClass: "text-muted", weakestPillar: "N/A",
    breakdown: { yield: 0, water: 0, financial: 0, stress: 0 }
  };
}


function getHistoricalYieldCalibration(state: FarmState, lot: Batch, type: import("@/lib/domain").TreeType, rainMm?: number): number {
  const annualYields = aggregateYieldsByYear(
    state.yields.filter(y => y.lotId === lot.id)
  ).slice(0, 4);

  if (annualYields.length === 0) return 1;

  let weightedRatio = 0;
  let weightTotal = 0;
  annualYields.forEach((annual, index) => {
    if (annual.totalKg <= 0) return;
    const modelAtHarvest = batchEstimatedProductionKg({
      batch: lot,
      type,
      atISO: `${annual.year}-11-01T00:00:00.000Z`,
      rainMm,
    });
    if (modelAtHarvest <= 0) return;
    const weight = Math.max(1, 4 - index);
    const ratio = Math.min(1.5, Math.max(0.5, annual.totalKg / modelAtHarvest));
    weightedRatio += ratio * weight;
    weightTotal += weight;
  });

  return weightTotal > 0 ? weightedRatio / weightTotal : 1;
}

/**
 * 2. Prediction Engine (Senya Forecasting Module)
 */
export function computeLotForecast(state: FarmState, lotId: UUID, rainMm?: number): LotForecast {
  const targetYear = getForecastSeasonYear();
  const lot = state.lots.find((l) => l.id === lotId);
  if (!lot) return { seasonYear: targetYear, yieldKg: 0, costDt: 0, profitDt: 0, confidence: "Faible", risks: [] };
  const type = state.types.find((t) => t.id === lot.typeId);
  if (!type) {
    return {
      seasonYear: targetYear,
      yieldKg: 0,
      costDt: 0,
      profitDt: 0,
      confidence: "Faible",
      risks: ["Variété inconnue — associez une variété à ce lot"],
    };
  }

  const harvestISO = `${targetYear}-11-01T00:00:00.000Z`;
  const effectiveRain = rainMm ?? state.settings.pluviometrieAnnuelleMm;
  
  // 1. Base Expected Yield (from Gompertz engine) evaluated at harvest time!
  const uncalibratedYield = batchEstimatedProductionKg({ batch: lot, type, atISO: harvestISO, rainMm: effectiveRain });
  let predictedYield = uncalibratedYield * getHistoricalYieldCalibration(state, lot, type, effectiveRain);
  
  // Adjust based on historical Farm Memory Yields (aggregated per season/year)
  const annualYields = aggregateYieldsByYear(state.yields.filter(y => y.lotId === lotId));
  let confidence: "Faible" | "Moyenne" | "Élevée" = "Faible";
  const risks: string[] = [];

  if (annualYields.length > 0) {
    confidence = annualYields.length >= 3 ? "Élevée" : "Moyenne";
    // Check for alternating bearing (alternance) using the season directly preceding targetYear
    const previousYear = targetYear - 1;
    const prevSeason = annualYields.find(y => y.year === previousYear);
    if (prevSeason) {
      const prevExpected = batchEstimatedProductionKg({
        batch: lot,
        type,
        atISO: `${previousYear}-11-01T00:00:00.000Z`,
        rainMm: effectiveRain,
      });
      // Compare against uncalibrated model baseline so calibration doesn't hide a bumper crop
      const thresholdBaseline = prevExpected > 0 ? prevExpected : uncalibratedYield;
      if (thresholdBaseline > 0 && prevSeason.totalKg > thresholdBaseline * 1.1) {
        let alternanceFactor = 0.7; // Default
        const varietyNom = type.nom.toLowerCase();
        
        if (varietyNom.includes("chemlali")) {
          alternanceFactor = 0.5; // Very strong alternance
        } else if (varietyNom.includes("koroneiki")) {
          alternanceFactor = 0.85; // More regular production
        } else if (varietyNom.includes("chétoui")) {
          alternanceFactor = 0.6; // Strong alternance
        }

        predictedYield *= alternanceFactor;
        risks.push(`Risque d'alternance (${type.nom}) : Année de repos végétatif suite à un pic de production en ${previousYear}.`);
      }
    }
  } else {
    risks.push("Manque de données historiques de récolte");
  }

  // 2. Base Expected Cost (OPEX récurrent uniquement — exclut CAPEX plantation/équipement)
  const oneYearAgoISO = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const hasIrrigatedLots = state.lots.some((l) => l.irrigation !== "non_irrigue");
  
  // Dépenses OPEX spécifiques au lot
  const recentLotExpenses = state.depenses.filter(
    e => e.lotId === lotId && e.dateISO >= oneYearAgoISO && isOpexCategory(e.categorie)
  );
  const lotSpecificCost = recentLotExpenses.reduce((sum, e) => sum + e.montant, 0);

  // Dépenses OPEX globales (sans lotId) réparties intelligemment (irrigation exclut les lots bour)
  const recentGlobalExpenses = state.depenses.filter(
    e => !e.lotId && e.dateISO >= oneYearAgoISO && isOpexCategory(e.categorie)
  );
  let allocatedGlobalCost = 0;

  recentGlobalExpenses.forEach(exp => {
    const totalWeight = state.lots.reduce(
      (acc, l) => acc + getLotResourceWeight(l, exp.categorie as ExpenseCategory, hasIrrigatedLots),
      0
    );
    const myWeight = getLotResourceWeight(lot, exp.categorie as ExpenseCategory, hasIrrigatedLots);
    const share = totalWeight > 0 ? (myWeight / totalWeight) : 0;
    allocatedGlobalCost += (exp.montant * share);
  });

  const baseCostLastYear = lotSpecificCost + allocatedGlobalCost;

  let predictedCost = 0;
  if (baseCostLastYear > 0) {
    predictedCost = baseCostLastYear * 1.05; // Ajout d'un buffer/inflation de 5%
  } else {
    // Fallback: estimate 5 DT per tree if no data
    predictedCost = lot.nbArbres * 5;
  }

  // 3. Risks
  if (lot.irrigation === "non_irrigue") {
    risks.push("Sensibilité extrême au stress hydrique");
  }
  const growthStatus = lot.etatCroissance ?? 3;
  if (growthStatus < 3) {
    risks.push("Croissance sous-optimale limitant le potentiel");
  }
  if (lot.stressLevel === "eleve") {
    risks.push("Stress élevé détecté : impact fort (-60%) sur la production");
  } else if (lot.stressLevel === "moyen") {
    risks.push("Stress modéré détecté : impact (-30%) sur la production");
  }


  // 4. Profit
  const pricePerKg = Math.max(0, state.settings.prixKgOlives || 0);
  const predictedRevenue = predictedYield * pricePerKg;
  const predictedProfit = predictedRevenue - predictedCost;

  if (predictedProfit < 0 && predictedYield > 0) {
    risks.push("Risque de rentabilité négative");
  }

  return {
    seasonYear: targetYear,
    yieldKg: Math.round(predictedYield),
    costDt: Math.round(predictedCost),
    profitDt: Math.round(predictedProfit),
    confidence,
    risks
  };
}

export function computeGlobalHealth(state: FarmState, rainMm?: number): number {
  if (state.lots.length === 0) return 0;
  
  let totalWeightedScore = 0;
  let totalTrees = 0;

  for (const lot of state.lots) {
    const health = computeLotHealth(state, lot.id, rainMm);
    totalWeightedScore += (health.total * lot.nbArbres);
    totalTrees += lot.nbArbres;
  }

  if (totalTrees === 0) return 0;
  return Math.round(totalWeightedScore / totalTrees);
}

export type MultiYearForecast = {
  year: number;
  yieldKg: number;
  costDt: number;
  revenueDt: number;
  profitDt: number;
};

/**
 * 3. Multi-Year Anticipation Engine
 */
export function computeMultiYearForecast(
  state: FarmState,
  yearsToProject: number = 10,
  rainMm?: number
): MultiYearForecast[] {
  const forecasts: MultiYearForecast[] = [];
  const startYear = getForecastSeasonYear();
  const effectiveRain = rainMm ?? state.settings.pluviometrieAnnuelleMm;
  const pricePerKg = Math.max(0, state.settings.prixKgOlives || 0);

  // Align Year 0 directly with computeLotForecast so both tabs share the exact same target season year
  const seasonForecasts = state.lots.map((l) => computeLotForecast(state, l.id, effectiveRain));
  const year0Yield = seasonForecasts.reduce((sum, f) => sum + f.yieldKg, 0);
  const year0Cost = seasonForecasts.reduce((sum, f) => sum + f.costDt, 0);

  for (let i = 0; i < yearsToProject; i++) {
    const targetYear = startYear + i;
    const harvestISO = `${targetYear}-11-01T00:00:00.000Z`; // Période de récolte (Novembre)

    let totalYield = 0;
    if (i === 0) {
      totalYield = year0Yield;
    } else {
      for (const lot of state.lots) {
        const type = state.types.find(t => t.id === lot.typeId);
        if (!type) continue;
        const modelYield = batchEstimatedProductionKg({ batch: lot, type, atISO: harvestISO, rainMm: effectiveRain });
        totalYield += modelYield * getHistoricalYieldCalibration(state, lot, type, effectiveRain);
      }
    }

    // Coût total pour cette année (base saison + 2% inflation cumulative)
    const inflationFactor = Math.pow(1.02, i);
    const totalCost = year0Cost * inflationFactor;

    const revenue = totalYield * pricePerKg;
    
    forecasts.push({
      year: targetYear,
      yieldKg: Math.round(totalYield),
      costDt: Math.round(totalCost),
      revenueDt: Math.round(revenue),
      profitDt: Math.round(revenue - totalCost),
    });
  }

  return forecasts;
}

