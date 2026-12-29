"use client";

import * as React from "react";
import { AppShell } from "@/components/AppShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { useFarmData } from "@/lib/useFarmData";
import { getSeasonStatus } from "@/lib/intelligence";
import { formatDateLong, formatMoneyDT, formatKg } from "@/lib/format";
import {
  Printer,
  Plus,
  Trash2,
  Edit2,
  X,
  Search,
  Sprout,
  ShieldAlert,
  Wallet,
} from "lucide-react";
import { Select } from "@/components/ui/Select";
import { Badge } from "@/components/ui/Badge";
import { cn } from "@/lib/cn";

type MemoryEvent = {
  id: string;
  dateISO: string;
  type: "expense" | "treatment" | "yield";
  title: string;
  subtitle?: string;
  lotId?: string;
  lotName?: string;
  amount?: number;
};

export default function MemoryPage() {
  const farm = useFarmData();
  const [search, setSearch] = React.useState("");
  const [filterType, setFilterType] = React.useState<string>("all");
  const [filterSeason, setFilterSeason] = React.useState<string>("all");
  const [isAddYieldOpen, setIsAddYieldOpen] = React.useState(false);

  // Add Yield form state
  const [selectedLotIds, setSelectedLotIds] = React.useState<Set<string>>(new Set());
  const [yDate, setYDate] = React.useState(new Date().toISOString().slice(0, 10));
  const [yQuantite, setYQuantite] = React.useState("");
  const [yQuantiteVendue, setYQuantiteVendue] = React.useState("");
  const [yPrixVente, setYPrixVente] = React.useState("");
  const [yRendementHuile, setYRendementHuile] = React.useState("");
  const [yNote, setYNote] = React.useState("");
  const [formError, setFormError] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [editingEvent, setEditingEvent] = React.useState<MemoryEvent | null>(null);

  function resetYieldForm() {
    setSelectedLotIds(new Set());
    setYDate(new Date().toISOString().slice(0, 10));
    setYQuantite("");
    setYQuantiteVendue("");
    setYPrixVente("");
    setYRendementHuile("");
    setYNote("");
    setFormError(null);
  }

  function openAddYieldModal() {
    setEditingEvent(null);
    resetYieldForm();
    setIsAddYieldOpen(true);
  }

  function closeYieldModal() {
    setIsAddYieldOpen(false);
    setEditingEvent(null);
    resetYieldForm();
  }

  function allocateProportionally(
    total: number,
    lots: typeof farm.lots
  ): Array<{ lotId: string; lotName: string; value: number }> {
    const totalTrees = lots.reduce((sum, l) => sum + l.nbArbres, 0);
    let allocated = 0;
    return lots.map((lot, idx) => {
      if (idx === lots.length - 1) {
        return {
          lotId: lot.id,
          lotName: lot.nom,
          value: Number(Math.max(0, total - allocated).toFixed(2)),
        };
      }
      const prop = totalTrees > 0 ? lot.nbArbres / totalTrees : 1 / lots.length;
      const val = Number((total * prop).toFixed(2));
      allocated += val;
      return { lotId: lot.id, lotName: lot.nom, value: val };
    });
  }

  if (farm.loading) {
    return (
      <AppShell title="Mémoire Agricole">
        <p className="text-sm text-muted animate-pulse">Chargement de l'historique...</p>
      </AppShell>
    );
  }

  // Build unified timeline
  const events: MemoryEvent[] = [
    ...farm.depenses.map((e) => ({
      id: `exp-${e.id}`,
      dateISO: e.dateISO,
      type: "expense" as const,
      title: `Dépense : ${e.categorie}`,
      subtitle: e.note || undefined,
      lotId: e.lotId,
      lotName: farm.lots.find((l) => l.id === e.lotId)?.nom,
      amount: e.montant,
    })),
    ...farm.treatments.map((t) => ({
      id: `trt-${t.id}`,
      dateISO: t.dateISO,
      type: "treatment" as const,
      title: `Traitement : ${t.maladie}`,
      subtitle: t.produit + (t.notes ? ` (${t.notes})` : ""),
      lotId: t.lotId,
      lotName: farm.lots.find((l) => l.id === t.lotId)?.nom,
    })),
    ...farm.yields.map((y) => {
      const revenue =
        y.quantiteVendueKg !== undefined && y.prixVenteUnitaire !== undefined
          ? y.quantiteVendueKg * y.prixVenteUnitaire
          : undefined;
      const oilKg =
        y.rendementHuilePct !== undefined
          ? (y.quantiteKg * y.rendementHuilePct) / 100
          : undefined;
      return {
        id: `yld-${y.id}`,
        dateISO: y.dateISO,
        type: "yield" as const,
        title: "Récolte enregistrée",
        subtitle: [
          y.note,
          y.quantiteVendueKg !== undefined ? `${formatKg(y.quantiteVendueKg)} vendus` : undefined,
          y.prixVenteUnitaire !== undefined
            ? `${y.prixVenteUnitaire} DT/kg${revenue !== undefined ? ` (${formatMoneyDT(revenue)})` : ""}`
            : undefined,
          y.rendementHuilePct !== undefined
            ? `${y.rendementHuilePct}% huile${oilKg !== undefined ? ` (${formatKg(oilKg)})` : ""}`
            : undefined,
        ].filter(Boolean).join(" · ") || undefined,
        lotId: y.lotId,
        lotName: farm.lots.find((l) => l.id === y.lotId)?.nom,
        amount: y.quantiteKg,
      };
    }),
  ].sort((a, b) => b.dateISO.localeCompare(a.dateISO));

  const availableSeasons = Array.from(
    new Set(events.map((e) => e.dateISO.slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))
  ).sort((a, b) => b.localeCompare(a));

  const filteredEvents = events.filter((e) => {
    if (filterType !== "all" && e.type !== filterType) return false;
    if (filterSeason !== "all" && !e.dateISO.startsWith(`${filterSeason}-`)) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      if (
        !e.title.toLowerCase().includes(q) &&
        !e.subtitle?.toLowerCase().includes(q) &&
        !e.lotName?.toLowerCase().includes(q) &&
        !e.dateISO.includes(q)
      )
        return false;
    }
    return true;
  });

  // Group filtered events by season/year (descending)
  const groupedBySeason = Array.from(
    filteredEvents.reduce((map, ev) => {
      const year = ev.dateISO.slice(0, 4);
      const list = map.get(year) ?? [];
      list.push(ev);
      map.set(year, list);
      return map;
    }, new Map<string, MemoryEvent[]>())
  ).sort((a, b) => b[0].localeCompare(a[0]));

  async function handleAddYield(ev: React.FormEvent) {
    ev.preventDefault();
    setFormError(null);
    if (!editingEvent && selectedLotIds.size === 0) {
      setFormError("Sélectionnez au moins un lot.");
      return;
    }
    if (!yDate || yQuantite.trim() === "") {
      setFormError("La date et la quantité récoltée sont obligatoires.");
      return;
    }

    const totalQuantite = Number(yQuantite);
    const totalVendue = yQuantiteVendue.trim() !== "" ? Number(yQuantiteVendue) : undefined;
    const unitPrice = yPrixVente.trim() !== "" ? Number(yPrixVente) : undefined;
    const rendementHuile = yRendementHuile.trim() !== "" ? Number(yRendementHuile) : undefined;
    const trimmedNote = yNote.trim();

    if (!Number.isFinite(totalQuantite) || totalQuantite < 0) {
      setFormError("La quantité récoltée doit être un nombre positif.");
      return;
    }
    if (totalVendue !== undefined && (!Number.isFinite(totalVendue) || totalVendue < 0 || totalVendue > totalQuantite)) {
      setFormError("La quantité vendue doit être comprise entre 0 et la quantité récoltée.");
      return;
    }
    if (unitPrice !== undefined && (!Number.isFinite(unitPrice) || unitPrice < 0)) {
      setFormError("Le prix de vente unitaire doit être un nombre positif.");
      return;
    }
    if (rendementHuile !== undefined && (!Number.isFinite(rendementHuile) || rendementHuile < 0 || rendementHuile > 100)) {
      setFormError("Le rendement en huile doit être compris entre 0% et 100%.");
      return;
    }

    setIsSubmitting(true);
    try {
      if (editingEvent) {
        const id = editingEvent.id.slice(editingEvent.id.indexOf("-") + 1);
        await farm.actions.updateYield(id, {
          quantiteKg: totalQuantite,
          quantiteVendueKg: totalVendue ?? null,
          prixVenteUnitaire: unitPrice ?? null,
          rendementHuilePct: rendementHuile ?? null,
          note: trimmedNote || null,
          dateISO: yDate,
        });
      } else {
        const selectedLots = farm.lots.filter((l) => selectedLotIds.has(l.id));
        const qtyAlloc = allocateProportionally(totalQuantite, selectedLots);
        const soldAlloc =
          totalVendue !== undefined ? allocateProportionally(totalVendue, selectedLots) : null;
        for (let i = 0; i < selectedLots.length; i++) {
          await farm.actions.addYield({
            lotId: selectedLots[i].id,
            dateISO: yDate,
            quantiteKg: qtyAlloc[i].value,
            quantiteVendueKg: soldAlloc ? soldAlloc[i].value : undefined,
            prixVenteUnitaire: unitPrice,
            rendementHuilePct: rendementHuile,
            note: trimmedNote || undefined,
          });
        }
      }
      closeYieldModal();
    } catch (err: unknown) {
      setFormError(
        err instanceof Error ? err.message : "Impossible d'enregistrer la récolte."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  function openEditModal(e: MemoryEvent) {
    setFormError(null);
    setEditingEvent(e);
    setYQuantite(e.amount != null ? String(e.amount) : "");
    const id = e.id.slice(e.id.indexOf("-") + 1);
    const yr = farm.yields.find((y) => y.id === id);
    if (yr) {
      setYQuantiteVendue(yr.quantiteVendueKg != null ? String(yr.quantiteVendueKg) : "");
      setYPrixVente(yr.prixVenteUnitaire != null ? String(yr.prixVenteUnitaire) : "");
      setYRendementHuile(yr.rendementHuilePct != null ? String(yr.rendementHuilePct) : "");
      setYNote(yr.note ?? "");
    } else {
      setYQuantiteVendue("");
      setYPrixVente("");
      setYRendementHuile("");
      setYNote("");
    }
    setYDate(e.dateISO);
    setSelectedLotIds(e.lotId ? new Set([e.lotId]) : new Set());
    setIsAddYieldOpen(true);
  }

  async function handleDelete(e: MemoryEvent) {
    const id = e.id.slice(e.id.indexOf("-") + 1);
    if (e.type === "yield") await farm.actions.removeYield(id);
    else if (e.type === "expense") await farm.actions.removeExpense(id);
    else if (e.type === "treatment") await farm.actions.removeTreatment(id);
  }

  const typeConfig = {
    expense: {
      icon: <Wallet className="w-3.5 h-3.5" />,
      badge: "danger" as const,
      label: "Dépense",
    },
    treatment: {
      icon: <ShieldAlert className="w-3.5 h-3.5" />,
      badge: "warning" as const,
      label: "Traitement",
    },
    yield: {
      icon: <Sprout className="w-3.5 h-3.5" />,
      badge: "success" as const,
      label: "Récolte",
    },
  };

  return (
    <AppShell
      title="Mémoire Agricole"
      actions={
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5 print:hidden"
            onClick={() => window.print()}
          >
            <Printer className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Exporter</span>
          </Button>
          <Button
            size="sm"
            className="gap-1.5 print:hidden"
            onClick={openAddYieldModal}
          >
            <Plus className="w-3.5 h-3.5" />
            Récolte
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Search + filters */}
        <div className="flex flex-wrap sm:flex-nowrap gap-2 print:hidden">
          <div className="relative flex-1 min-w-48">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
            <Input
              placeholder="Rechercher par lot, date, événement..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>
          <Select
            value={filterSeason}
            onChange={(e) => setFilterSeason(e.target.value)}
            className="w-40"
          >
            <option value="all">Toutes saisons</option>
            {availableSeasons.map((yr) => (
              <option key={yr} value={yr}>
                Saison {yr}
              </option>
            ))}
          </Select>
          <Select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="w-40"
          >
            <option value="all">Tout l'historique</option>
            <option value="yield">Récoltes</option>
            <option value="expense">Dépenses</option>
            <option value="treatment">Traitements</option>
          </Select>
        </div>

        {/* Timeline grouped by season/year */}
        {groupedBySeason.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 py-16 rounded-lg border border-dashed border-border text-center">
            <span className="text-3xl opacity-30">📂</span>
            <p className="text-sm text-muted">Aucune archive trouvée</p>
          </div>
        ) : (
          <div className="space-y-4">
            {groupedBySeason.map(([year, seasonEvents]) => {
              const yearNum = Number(year);
              const status = Number.isFinite(yearNum) ? getSeasonStatus(yearNum) : "passee";
              const seasonHarvestKg = seasonEvents
                .filter((e) => e.type === "yield")
                .reduce((sum, e) => sum + (e.amount ?? 0), 0);
              const seasonExpenseDt = seasonEvents
                .filter((e) => e.type === "expense")
                .reduce((sum, e) => sum + (e.amount ?? 0), 0);

              return (
                <div key={year} className="rounded-lg border border-border bg-card overflow-hidden">
                  <div className="flex items-center justify-between flex-wrap gap-2 px-4 py-2.5 bg-secondary/40 border-b border-border">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm">Saison {year}</span>
                      <Badge
                        variant={
                          status === "en_cours"
                            ? "success"
                            : status === "prochaine"
                            ? "primary"
                            : "muted"
                        }
                        className="text-[10px]"
                      >
                        {status === "en_cours"
                          ? "En cours"
                          : status === "prochaine"
                          ? "Prochaine saison"
                          : status === "future"
                          ? "À venir"
                          : "Passée"}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-muted">
                      {seasonHarvestKg > 0 && (
                        <span>
                          Récolté : <strong className="text-success">{formatKg(seasonHarvestKg)}</strong>
                        </span>
                      )}
                      {seasonExpenseDt > 0 && (
                        <span>
                          Dépenses : <strong className="text-danger">{formatMoneyDT(seasonExpenseDt)}</strong>
                        </span>
                      )}
                      <span>{seasonEvents.length} évt.</span>
                    </div>
                  </div>
                  <div className="divide-y divide-border">
                    {seasonEvents.map((event) => {
                      const cfg = typeConfig[event.type];
                      return (
                        <div
                          key={event.id}
                          className="flex items-start gap-3 px-4 py-3 hover:bg-secondary/30 group transition-colors"
                        >
                          {/* Type dot */}
                          <div className="mt-0.5 shrink-0">
                            <Badge variant={cfg.badge} className="gap-1">
                              {cfg.icon}
                              <span className="hidden sm:inline">{cfg.label}</span>
                            </Badge>
                          </div>

                          {/* Content */}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="font-semibold text-sm">{event.title}</div>
                                {event.subtitle && (
                                  <div className="text-xs text-muted mt-0.5 line-clamp-1">
                                    {event.subtitle}
                                  </div>
                                )}
                              </div>
                              {event.amount !== undefined && (
                                <span
                                  className={cn(
                                    "font-bold text-sm shrink-0",
                                    event.type === "expense" ? "text-danger" : "text-success"
                                  )}
                                >
                                  {event.type === "expense"
                                    ? `-${formatMoneyDT(event.amount)}`
                                    : `+${formatKg(event.amount)}`}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 mt-1">
                              <span className="text-[10px] text-muted">
                                {formatDateLong(event.dateISO)}
                              </span>
                              {event.lotName && (
                                <Badge variant="primary" className="text-[9px]">
                                  {event.lotName}
                                </Badge>
                              )}
                            </div>
                          </div>

                          {/* Actions */}
                          <div className="flex gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                            {event.type === "yield" && (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-muted"
                                onClick={() => openEditModal(event)}
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-danger"
                              onClick={() => handleDelete(event)}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add/Edit Yield modal */}
      {isAddYieldOpen && (() => {
        const previewQty = Number(yQuantite);
        const previewSold = yQuantiteVendue.trim() !== "" ? Number(yQuantiteVendue) : undefined;
        const previewPrice = yPrixVente.trim() !== "" ? Number(yPrixVente) : undefined;
        const previewOilPct = yRendementHuile.trim() !== "" ? Number(yRendementHuile) : undefined;
        const selectedLots = farm.lots.filter((l) => selectedLotIds.has(l.id));
        const showAllocation = !editingEvent && selectedLots.length > 1 && Number.isFinite(previewQty) && previewQty > 0;
        const allocationPreview = showAllocation ? allocateProportionally(previewQty, selectedLots) : [];
        const previewRevenue =
          previewSold !== undefined && previewPrice !== undefined && Number.isFinite(previewSold) && Number.isFinite(previewPrice)
            ? previewSold * previewPrice
            : undefined;
        const previewOilKg =
          Number.isFinite(previewQty) && previewQty > 0 && previewOilPct !== undefined && Number.isFinite(previewOilPct) && previewOilPct >= 0 && previewOilPct <= 100
            ? (previewQty * previewOilPct) / 100
            : undefined;

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-foreground/20 backdrop-blur-sm"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                closeYieldModal();
              }
            }}
          >
            <div className="bg-card rounded-xl border border-border shadow-2xl w-full max-w-md p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold">
                    {editingEvent ? "Modifier la récolte" : "Enregistrer une récolte"}
                  </h2>
                  {editingEvent?.lotName && (
                    <p className="text-xs text-muted mt-0.5">Parcelle : {editingEvent.lotName}</p>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={closeYieldModal}
                >
                  <X className="w-4 h-4" />
                </Button>
              </div>

              <form onSubmit={handleAddYield} className="space-y-3">
                {formError && (
                  <div className="rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-danger">
                    {formError}
                  </div>
                )}

                {!editingEvent && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted">Parcelles (répartition auto par nb d'arbres)</label>
                    <div className="flex flex-wrap gap-1.5">
                      {farm.lots.map((l) => {
                        const isSel = selectedLotIds.has(l.id);
                        return (
                          <button
                            key={l.id}
                            type="button"
                            onClick={() => {
                              const next = new Set(selectedLotIds);
                              if (next.has(l.id)) next.delete(l.id);
                              else next.add(l.id);
                              setSelectedLotIds(next);
                              setFormError(null);
                            }}
                            className={cn(
                              "px-2.5 py-1 text-xs rounded-md border font-medium transition-colors",
                              isSel
                                ? "bg-primary text-primary-foreground border-primary"
                                : "bg-card border-border text-muted hover:border-primary/40"
                            )}
                          >
                            {l.nom}
                          </button>
                        );
                      })}
                    </div>
                    {selectedLotIds.size === 0 && (
                      <p className="text-[10px] text-danger font-medium">Sélectionnez au moins un lot</p>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-muted">Date</label>
                      {/^\d{4}/.test(yDate) && (
                        <span className="text-[10px] font-medium text-primary">
                          Saison {yDate.slice(0, 4)}
                        </span>
                      )}
                    </div>
                    <Input type="date" value={yDate} onChange={(e) => setYDate(e.target.value)} required />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted">Quantité totale (kg)</label>
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      value={yQuantite}
                      onChange={(e) => setYQuantite(e.target.value)}
                      required
                      placeholder="1200"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted">Qté vendue (kg)</label>
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      value={yQuantiteVendue}
                      onChange={(e) => setYQuantiteVendue(e.target.value)}
                      placeholder="Optionnel"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted">Prix (DT/kg)</label>
                    <Input
                      type="number"
                      step="0.001"
                      min="0"
                      value={yPrixVente}
                      onChange={(e) => setYPrixVente(e.target.value)}
                      placeholder="Optionnel"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted">Rendement huile (%)</label>
                    <Input
                      type="number"
                      step="0.1"
                      min="0"
                      max="100"
                      value={yRendementHuile}
                      onChange={(e) => setYRendementHuile(e.target.value)}
                      placeholder="Optionnel"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted">Note (optionnel)</label>
                  <Input
                    value={yNote}
                    onChange={(e) => setYNote(e.target.value)}
                    placeholder="Ex: Première cueillette, moulin X..."
                  />
                </div>

                {(showAllocation || previewRevenue !== undefined || previewOilKg !== undefined) && (
                  <div className="rounded-md border border-border bg-secondary/30 px-3 py-2 text-xs space-y-1">
                    {(previewRevenue !== undefined || previewOilKg !== undefined) && (
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-foreground">
                        {previewRevenue !== undefined && (
                          <span>
                            Revenu estimé : <strong>{formatMoneyDT(previewRevenue)}</strong>
                          </span>
                        )}
                        {previewOilKg !== undefined && (
                          <span>
                            Huile estimée : <strong>{formatKg(previewOilKg)}</strong>
                          </span>
                        )}
                      </div>
                    )}
                    {showAllocation && (
                      <div className="text-muted">
                        Répartition :{" "}
                        {allocationPreview
                          .map((a) => `${a.lotName} (${formatKg(a.value)})`)
                          .join(" · ")}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1"
                    onClick={closeYieldModal}
                    disabled={isSubmitting}
                  >
                    Annuler
                  </Button>
                  <Button
                    type="submit"
                    className="flex-1"
                    disabled={
                      isSubmitting || (!editingEvent && selectedLotIds.size === 0)
                    }
                  >
                    {isSubmitting ? "Enregistrement..." : "Enregistrer"}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </AppShell>
  );
}
