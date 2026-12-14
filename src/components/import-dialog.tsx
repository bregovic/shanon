"use client";

/**
 * Import do číselníku: výběr souboru → Zkontrolovat (nic se neuloží) →
 * Importovat. Ukáže, jak se sloupce spárovaly, a chyby po řádcích.
 */
import { withBusy, busyProgress } from "@/lib/busy";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { imageBatches, imagePath, prepareImages } from "@/lib/import-images";
import {
  Badge,
  Button,
  Dialog,
  Dropdown,
  Option,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Link,
  MessageBar,
  MessageBarBody,
  Spinner,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  Text,
  makeStyles,
  tokens,
} from "@fluentui/react-components";
import { ArrowUpload24Regular } from "@fluentui/react-icons";
import { importAction, importMapsAction } from "@/app/actions";
import type { ImportReport } from "@/server/import";
import type { UiLabels } from "@/server/ui";

const useStyles = makeStyles({
  surface: { maxWidth: "820px", width: "calc(100vw - 32px)" },
  body: { display: "flex", flexDirection: "column", gap: "12px" },
  file: { display: "flex", gap: "12px", alignItems: "center", flexWrap: "wrap" },
  cols: { display: "flex", flexWrap: "wrap", gap: "6px" },
  errors: { maxHeight: "260px", overflow: "auto", border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium },
});

type L = UiLabels["importer"];
const fill = (s: string, p: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(p[k] ?? ""));

export function ImportButton({
  objectId,
  labels,
  onDone,
  hasImages = false,
  fixed,
  dataQuery,
}: {
  objectId: string;
  labels: L;
  onDone: () => void;
  hasImages?: boolean;
  /** pevné hodnoty každého řádku (řádky dokladu: odkaz na rodiče) */
  fixed?: Record<string, string>;
  /** šablona s daty: filtry a řazení seznamu (bez = jen prázdná šablona) */
  dataQuery?: () => string;
}) {
  const st = useStyles();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const file = files[0] ?? null;
  // vydané faktury: víc souborů ISDOC (i ZIP) najednou; ostatní objekty víc souborů po jednom (výkazy Seyfor + IGS)
  const isdoc = objectId === "ar.invoice";
  const [images, setImages] = useState<File[]>([]);
  const [imageDir, setImageDir] = useState<string | null>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState<string>();
  // mapování importu z Integrace (soubor z jiného systému)
  const [maps, setMaps] = useState<{ id: string; label: string }[]>([]);
  const [mapId, setMapId] = useState("");
  const input = useRef<HTMLInputElement>(null);

  // vybrané obrázky / ZIP: rozbalit a zmenšit hned po výběru (pak se posílají po dávkách)
  const pickImages = (picked: File[]) => {
    setReport(null);
    setBusy(true);
    void prepareImages(picked)
      .then(setImages)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };

  const run = async (dryRun: boolean) => {
    if (!file) return;
    setBusy(true);
    setError(undefined);
    // víc souborů: každý zvlášť (limit těla akce, mapování podle hlavičky každého souboru), výsledek po souborech.
    // ISDOC: chyba souboru = přeskočen s upozorněním; jinak chyba blokuje Importovat jako u jednoho souboru
    if (files.length > 1) {
      const sum: ImportReport = { total: 0, created: 0, updated: 0, skipped: 0, columns: [], missing: [], errors: [], warnings: [], applied: false, files: [] };
      let viaList: string | null = null;
      for (const [i, f] of files.entries()) {
        const fd = new FormData();
        fd.set("objectId", objectId);
        fd.set("file", f);
        fd.set("dryRun", dryRun ? "1" : "0");
        if (mapId) fd.set("mapId", mapId);
        if (fixed) fd.set("fixed", JSON.stringify(fixed));
        const res = await withBusy({ kind: "import" }, () => (busyProgress(i, files.length), importAction(fd))).catch(() => null);
        if (!res?.ok) {
          const message = `${f.name}: ${res?.ok === false ? res.message : "?"}`;
          sum.total++;
          sum.skipped++;
          if (isdoc) sum.warnings.push({ row: i + 1, column: f.name, message });
          else sum.errors.push({ row: 0, column: f.name, message });
          sum.files!.push({ name: f.name, created: 0, updated: 0, errors: 1 });
          continue;
        }
        const r = res.data;
        // soubor zpracovala dávka jiného objektu (importVia): po všech souborech otevřít seznam dávek
        if (r.open) {
          sum.files!.push({ name: f.name, created: 0, updated: 0, errors: 0 });
          viaList = r.open.replace(/\/[^/]+$/, "");
          continue;
        }
        sum.total += r.total;
        sum.created += r.created;
        sum.updated += r.updated;
        sum.skipped += r.skipped + (r.errors.length ? 1 : 0);
        const tag = (m: string) => (m.startsWith(f.name) ? m : `${f.name}: ${m}`);
        for (const x of r.warnings) sum.warnings.push({ row: x.row, column: f.name, message: tag(x.message) });
        for (const x of r.errors) (isdoc ? sum.warnings : sum.errors).push({ row: x.row, column: x.column ? `${f.name} · ${x.column}` : f.name, message: x.message });
        for (const m of r.missing) if (!sum.missing.includes(m)) sum.missing.push(m);
        sum.files!.push({ name: f.name, created: r.created, updated: r.updated, errors: r.errors.length, map: r.mapName });
        if (r.applied) sum.applied = true;
      }
      if (viaList && !sum.errors.length) {
        setBusy(false);
        setOpen(false);
        router.push(viaList);
        return;
      }
      if (!dryRun && (isdoc || !sum.errors.length)) sum.applied = true;
      setBusy(false);
      setReport(sum);
      if (sum.applied) onDone();
      return;
    }
    // obrázky po dávkách pod limit požadavku: každá dávka = stejný import (podle klíče aktualizuje), uloží obrázky své dávky;
    // varování „obrázek nenalezen“ platí jen to, které hlásí všechny dávky (obrázek není v žádné)
    const batches = images.length ? imageBatches(images) : [[]];
    let res: Awaited<ReturnType<typeof importAction>> | null = null;
    for (const batch of batches) {
      const fd = new FormData();
      fd.set("objectId", objectId);
      fd.set("file", file);
      fd.set("dryRun", dryRun ? "1" : "0");
      if (mapId) fd.set("mapId", mapId);
      if (fixed) fd.set("fixed", JSON.stringify(fixed));
      // relativní cesta ve složce (antoni/002_spek.jpg) slouží ke spárování se sloupcem Obrázek
      for (const im of batch) fd.append("images", im, imagePath(im));
      const r = await withBusy({ kind: "import" }, () => importAction(fd)).catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }));
      if (!r.ok || !res?.ok) res = r;
      else {
        const key = (w: { row: number; column?: string | null; message: string }) => `${w.row}|${w.column ?? ""}|${w.message}`;
        const now = new Set(r.data.warnings.map(key));
        const prev: ImportReport = res.data;
        res = { ok: true, data: { ...prev, warnings: prev.warnings.filter((w) => now.has(key(w))), applied: prev.applied && r.data.applied } };
      }
      if (!r.ok || r.data.open || r.data.errors.length) break;
    }
    setBusy(false);
    if (!res?.ok) {
      setReport(null);
      setError(res?.message);
      return;
    }
    // dávka jiného objektu (importVia): otevřít ji — náhled řádků a Použít jsou tam
    if (res.data.open) {
      setOpen(false);
      router.push(res.data.open);
      return;
    }
    setReport(res.data);
    if (res.data.applied) onDone();
  };

  const reset = (o: boolean) => {
    setOpen(o);
    if (o) void importMapsAction(objectId).then(setMaps).catch(() => setMaps([]));
    if (!o) {
      setFiles([]);
      setImages([]);
      setReport(null);
      setError(undefined);
    }
  };

  const ok = report && !report.errors.length;
  return (
    <>
      <Button appearance="subtle" icon={<ArrowUpload24Regular />} title={labels.title} onClick={() => reset(true)}>
        {labels.import}
      </Button>
      <Dialog open={open} onOpenChange={(_, d) => reset(d.open)}>
        <DialogSurface className={st.surface}>
          <DialogBody>
            <DialogTitle>{labels.title}</DialogTitle>
            <DialogContent className={st.body}>
              <Text>{labels.help}</Text>
              {maps.length > 0 && (
                <Dropdown
                  aria-label={labels.mapping}
                  placeholder={labels.mapping}
                  value={maps.find((m) => m.id === mapId)?.label ?? labels.mappingNone}
                  selectedOptions={[mapId]}
                  onOptionSelect={(_, d) => {
                    setMapId(String(d.optionValue ?? ""));
                    setReport(null);
                  }}
                >
                  <Option value="">{labels.mappingNone}</Option>
                  {maps.map((m) => (
                    <Option key={m.id} value={m.id}>
                      {m.label}
                    </Option>
                  ))}
                </Dropdown>
              )}
              <div className={st.file}>
                <input
                  ref={input}
                  type="file"
                  accept={isdoc ? ".csv,.txt,.xml,.xlsx,.xls,.isdoc,.isdocx,.pdf,.zip" : ".csv,.txt,.xml,.xlsx,.xls"}
                  multiple
                  aria-label={labels.title}
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setFiles(Array.from(e.target.files ?? []));
                    setReport(null);
                    setError(undefined);
                    setImageDir(null);
                    // cesty k obrázkům v souboru → složka, kterou je třeba vybrat
                    if (f && hasImages) void f.text().then((t) => setImageDir(commonImageDir(t)));
                  }}
                />
                <Link href={`/api/import-template/${objectId}`}>{labels.template}</Link>
                {dataQuery && <Link href={`/api/import-template/${objectId}?data=1&${dataQuery()}`}>{labels.templateData}</Link>}
              </div>
              {hasImages && (
                <div className={st.file}>
                  <Text>{labels.images}</Text>
                  {imageDir && (
                    <Text weight="semibold" style={{ width: "100%" }}>
                      {labels.imagesFolder.replace("{dir}", imageDir)}
                    </Text>
                  )}
                  <input
                    type="file"
                    multiple
                    accept="image/*"
                    aria-label={labels.images}
                    // složka i s podsložkami (Chrome, Edge, Firefox, Safari)
                    {...({ webkitdirectory: "" } as Record<string, string>)}
                    onChange={(e) => pickImages([...(e.target.files ?? [])])}
                  />
                  <Button size="small" onClick={() => filesInput.current?.click()}>
                    {labels.imagesFiles}
                  </Button>
                  <input
                    ref={filesInput}
                    type="file"
                    multiple
                    hidden
                    accept="image/jpeg,image/png,image/webp,image/gif,.zip,application/zip"
                    aria-label={labels.imagesFiles}
                    onChange={(e) => pickImages([...(e.target.files ?? [])])}
                  />
                  {images.length > 0 && <Text>{labels.imagesCount.replace("{n}", String(images.length))}</Text>}
                </div>
              )}
              {busy && <Spinner size="tiny" />}
              {error && (
                <MessageBar intent="error">
                  <MessageBarBody>{error}</MessageBarBody>
                </MessageBar>
              )}
              {report && (
                <>
                  <MessageBar intent={report.errors.length ? "error" : report.applied ? "success" : "info"}>
                    <MessageBarBody>
                      {report.errors.length
                        ? fill(labels.failed, { n: report.errors.length })
                        : fill(report.applied ? labels.done : labels.checkOk, { created: report.created, updated: report.updated })}
                      {report.mapName && <div>{labels.mappingDetected.replace("{map}", report.mapName)}</div>}
                    </MessageBarBody>
                  </MessageBar>
                  {!!report.files?.length && (
                    <ul style={{ margin: 0, paddingLeft: 18 }}>
                      {report.files.map((f) => (
                        <li key={f.name}>
                          <b>{f.name}</b>
                          {f.map ? ` · ${f.map}` : ""} · {fill(labels.fileResult, { created: f.created, updated: f.updated, errors: f.errors })}
                        </li>
                      ))}
                    </ul>
                  )}
                  {!!report.warnings.length && (
                    <MessageBar intent="warning">
                      <MessageBarBody>
                        {labels.warnings.replace("{n}", String(report.warnings.length))}
                        <ul style={{ margin: "4px 0 0", paddingLeft: 18, maxHeight: 120, overflowY: "auto" }}>
                          {report.warnings.slice(0, 50).map((w, i) => (
                            <li key={i}>
                              {labels.row} {w.row}: {w.message}
                            </li>
                          ))}
                        </ul>
                      </MessageBarBody>
                    </MessageBar>
                  )}
                  {!!report.missing.length && (
                    <MessageBar intent="warning">
                      <MessageBarBody>{fill(labels.missing, { fields: report.missing.join(", ") })}</MessageBarBody>
                    </MessageBar>
                  )}
                  <Text weight="semibold">{labels.columns}</Text>
                  <div className={st.cols}>
                    {report.columns.map((c) => (
                      <Badge
                        key={c.header}
                        appearance={c.status === "mapped" ? "tint" : "outline"}
                        color={c.status === "mapped" ? "brand" : "informative"}
                        title={c.status === "mapped" ? c.label ?? "" : c.status === "computed" ? labels.computed : labels.ignored}
                      >
                        {c.header}
                        {c.status === "mapped" && c.label && c.label !== c.header ? ` → ${c.label}` : c.status !== "mapped" ? ` (${c.status === "computed" ? labels.computed : labels.ignored})` : ""}
                      </Badge>
                    ))}
                  </div>
                  {!!report.errors.length && (
                    <div className={st.errors}>
                      <Table size="small">
                        <TableHeader>
                          <TableRow>
                            <TableHeaderCell style={{ width: 70 }}>{labels.row}</TableHeaderCell>
                            <TableHeaderCell style={{ width: 180 }}>{labels.column}</TableHeaderCell>
                            <TableHeaderCell>{labels.message}</TableHeaderCell>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {report.errors.map((e, i) => (
                            <TableRow key={i}>
                              <TableCell>{e.row}</TableCell>
                              <TableCell>{e.column ?? "—"}</TableCell>
                              <TableCell>{e.message}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </>
              )}
            </DialogContent>
            <DialogActions>
              <Button onClick={() => reset(false)}>{labels.close}</Button>
              {!report?.applied && (
                <>
                  <Button disabled={!file || busy} onClick={() => run(true)}>
                    {labels.check}
                  </Button>
                  <Button appearance="primary" disabled={!file || busy || (!!report && !ok)} onClick={() => run(false)}>
                    {labels.run}
                  </Button>
                </>
              )}
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  );
}

/**
 * Společná složka absolutních cest k obrázkům v souboru (C:\\…\\nahledy\\x.jpg
 * → C:\\…\\nahledy). Prohlížeč smí číst jen složku, kterou uživatel vybere.
 */
function commonImageDir(text: string): string | null {
  const paths = [...text.matchAll(/(?:[A-Za-z]:[\\/]|\\\\|\/)[^;,\t\r\n"]+\.(?:jpe?g|png|webp|gif)/gi)].map((m) => m[0].replace(/\//g, "\\"));
  if (!paths.length) return null;
  const parts = paths.map((p) => p.split("\\").slice(0, -1));
  const common: string[] = [];
  for (let i = 0; parts.every((p) => i < p.length && p[i].toLowerCase() === parts[0][i].toLowerCase()); i++) common.push(parts[0][i]);
  return common.length ? common.join("\\") : null;
}
