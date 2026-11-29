import type { Catalog, OrderDto, TableActivity } from '@bestellsystem/shared';
import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router';
import { OrderHistory } from '../../components/OrderHistory';
import { OrderScreen, type SendResult } from '../../components/OrderScreen';
import { linesFromCart, linesFromOrder, SentSheet } from '../../components/SentSheet';
import { TopBar } from '../../components/TopBar';
import { Empty, ErrorBox, Loading } from '../../components/ui';
import { api } from '../../lib/api';
import { useCatalog } from '../../lib/catalog';
import { cn } from '../../lib/format';
import { useLive } from '../../lib/live';
import { storage } from '../../lib/storage';

const RECENT_KEY = 'recent-tables';

function findTable(catalog: Catalog, tableId: number) {
  for (const area of catalog.areas) {
    const table = area.tables.find((t) => t.id === tableId);
    if (table) return { area, table };
  }
  return null;
}

function rememberTable(tableId: number) {
  const list = storage.get<number[]>(RECENT_KEY, []).filter((id) => id !== tableId);
  storage.set(RECENT_KEY, [tableId, ...list].slice(0, 8));
}

function NoCatalog({ error }: { error: string | null }) {
  return (
    <div className="min-h-full">
      <TopBar title="Bedienung" back="/" />
      <div className="p-4">{error ? <ErrorBox>{error}</ErrorBox> : <Loading />}</div>
    </div>
  );
}

function AreaPicker({ catalog }: { catalog: Catalog }) {
  const recent = storage
    .get<number[]>(RECENT_KEY, [])
    .map((id) => findTable(catalog, id))
    .filter((x): x is NonNullable<typeof x> => !!x);
  return (
    <div className="min-h-full">
      <TopBar
        title="Gang wählen"
        subtitle={catalog.event.name}
        right={
          <Link to="/bedienung/meine" className="rounded-xl px-3 py-2 text-sm font-semibold hover:bg-white/10">
            Meine
          </Link>
        }
      />
      <main className="mx-auto max-w-3xl space-y-6 p-4">
        {recent.length > 0 && (
          <section>
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">Zuletzt</h2>
            <div className="flex flex-wrap gap-2">
              {recent.map(({ area, table }) => (
                <Link
                  key={table.id}
                  to={`/bedienung/tisch/${table.id}`}
                  className="rounded-2xl bg-white px-4 py-3 font-semibold shadow-sm ring-1 ring-slate-200 active:scale-95"
                >
                  {area.name} · {table.label}
                </Link>
              ))}
            </div>
          </section>
        )}
        <section className="grid gap-3 sm:grid-cols-2">
          {catalog.areas.map((area) => (
            <Link
              key={area.id}
              to={`/bedienung/gang/${area.id}`}
              className="flex items-center justify-between rounded-3xl bg-sky-600 p-6 text-white shadow-md active:scale-[0.98]"
            >
              <span className="text-2xl font-bold">{area.name}</span>
              <span className="text-sm text-white/80">{area.tables.length} Tische</span>
            </Link>
          ))}
        </section>
        {catalog.areas.length === 0 && <Empty>Noch keine Gänge/Tische angelegt (Admin → Tische).</Empty>}
      </main>
    </div>
  );
}

/** Bestellungen pro Tisch (letzte 12 Stunden), live aktualisiert. */
function useTableActivity() {
  const [activity, setActivity] = useState<Map<number, TableActivity>>(new Map());
  const load = useCallback(async () => {
    try {
      const rows = await api.get<TableActivity[]>('/api/tables/activity?hours=12');
      setActivity(new Map(rows.map((r) => [r.tableId, r])));
    } catch {
      // Ohne Übersicht kann trotzdem bestellt werden.
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useLive(
    (msg) => {
      if (msg.type === 'order' && msg.order.kind === 'table') void load();
    },
    () => void load(),
  );
  return activity;
}

function TablePicker({ catalog }: { catalog: Catalog }) {
  const { areaId } = useParams();
  const area = catalog.areas.find((a) => a.id === Number(areaId));
  const activity = useTableActivity();
  if (!area) return <NoCatalog error="Gang nicht gefunden." />;
  return (
    <div className="min-h-full">
      <TopBar title={area.name} subtitle="Tisch wählen" back="/bedienung" />
      <main className="mx-auto max-w-3xl p-4">
        <div className="grid grid-cols-3 gap-3 min-[480px]:grid-cols-4 md:grid-cols-6">
          {area.tables.map((t) => {
            const act = activity.get(t.id);
            return (
              <div key={t.id} className="relative">
                <Link
                  to={`/bedienung/tisch/${t.id}`}
                  className={cn(
                    'flex aspect-square flex-col items-center justify-center rounded-2xl bg-white shadow-sm ring-1 active:scale-95 active:bg-slate-100',
                    act ? 'pb-7 ring-2 ring-sky-300' : 'ring-slate-200',
                  )}
                >
                  <span className="text-2xl font-bold">{t.label}</span>
                  {act && act.openItems > 0 && (
                    <span className="mt-1 rounded-full bg-amber-100 px-2 text-xs font-semibold text-amber-800">
                      {act.openItems} offen
                    </span>
                  )}
                </Link>
                {act && (
                  <Link
                    to={`/bedienung/tisch/${t.id}/protokoll`}
                    aria-label={`Protokoll Tisch ${t.label}`}
                    className="absolute inset-x-1.5 bottom-1.5 rounded-lg bg-slate-100 py-1 text-center text-xs font-semibold text-slate-700 active:bg-slate-200"
                  >
                    Protokoll
                  </Link>
                )}
              </div>
            );
          })}
        </div>
        {activity.size > 0 && (
          <p className="mt-4 text-center text-xs text-slate-500">
            Blau umrandet: Tisch hat Bestellungen in den letzten 12 Stunden. „Protokoll“ zeigt, was gebongt wurde.
          </p>
        )}
      </main>
    </div>
  );
}

function TableOrder({ catalog }: { catalog: Catalog }) {
  const { tableId } = useParams();
  const navigate = useNavigate();
  const found = findTable(catalog, Number(tableId));
  const [sent, setSent] = useState<SendResult | null>(null);
  const [formKey, setFormKey] = useState(0);

  useEffect(() => {
    if (found) rememberTable(found.table.id);
  }, [found]);

  if (!found) return <NoCatalog error="Tisch nicht gefunden – evtl. im Admin-Bereich geändert." />;
  const { area, table } = found;
  const label = `${area.name} · Tisch ${table.label}`;

  return (
    <div className="flex min-h-full flex-col">
      <TopBar
        title={`Tisch ${table.label}`}
        subtitle={area.name}
        back={`/bedienung/gang/${area.id}`}
        right={
          <Link
            to={`/bedienung/tisch/${table.id}/protokoll?von=bestellung`}
            className="rounded-xl px-3 py-2 text-sm font-semibold hover:bg-white/10"
          >
            Protokoll
          </Link>
        }
      />
      <OrderScreen
        key={formKey}
        catalog={catalog}
        kind="table"
        tableId={table.id}
        label={label}
        draftKey={`draft-table-${table.id}`}
        onSent={setSent}
      />
      {sent && (
        <SentSheet
          catalog={catalog}
          title={label}
          order={'order' in sent ? sent.order : null}
          queued={'queued' in sent}
          lines={'order' in sent ? linesFromOrder(sent.order) : linesFromCart(catalog, sent.cart)}
          primaryLabel="Nächste Bestellung"
          onPrimary={() => navigate(`/bedienung/gang/${area.id}`)}
          secondaryLabel="Gleicher Tisch"
          onSecondary={() => {
            setSent(null);
            setFormKey((k) => k + 1);
          }}
        />
      )}
    </div>
  );
}

/** Tischprotokoll: alles, was an diesem Tisch gebongt wurde, mit Status pro Position. */
function TableProtocol({ catalog }: { catalog: Catalog }) {
  const { tableId } = useParams();
  const [search] = useSearchParams();
  const found = findTable(catalog, Number(tableId));
  const [orders, setOrders] = useState<OrderDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setOrders(await api.get<OrderDto[]>(`/api/orders?tableId=${tableId}&hours=12`));
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [tableId]);
  useEffect(() => {
    void load();
  }, [load]);
  useLive(
    (msg) => {
      if (msg.type === 'order' && msg.order.tableId === Number(tableId)) void load();
    },
    () => void load(),
  );
  if (!found) return <NoCatalog error="Tisch nicht gefunden." />;
  const fromOrder = search.get('von') === 'bestellung';
  return (
    <div className="min-h-full">
      <TopBar
        title={`Tisch ${found.table.label}`}
        subtitle={`Protokoll · ${found.area.name}`}
        back={fromOrder ? `/bedienung/tisch/${found.table.id}` : `/bedienung/gang/${found.area.id}`}
        right={
          <Link
            to={`/bedienung/tisch/${found.table.id}`}
            className="rounded-xl bg-white/10 px-3 py-2 text-sm font-semibold hover:bg-white/20"
          >
            Bestellen
          </Link>
        }
      />
      <main className="mx-auto max-w-3xl p-4">
        {error && <ErrorBox>{error}</ErrorBox>}
        {orders === null ? <Loading /> : <OrderHistory catalog={catalog} orders={orders} onChanged={load} />}
      </main>
    </div>
  );
}

function OldHistoryRedirect() {
  const { tableId } = useParams();
  return <Navigate to={`/bedienung/tisch/${tableId}/protokoll?von=bestellung`} replace />;
}

function MyOrders({ catalog }: { catalog: Catalog }) {
  const [orders, setOrders] = useState<OrderDto[] | null>(null);
  const load = useCallback(async () => {
    setOrders(await api.get<OrderDto[]>('/api/orders?mine=true&hours=4&limit=50'));
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useLive(
    (msg) => {
      if (msg.type === 'order') void load();
    },
    () => void load(),
  );
  return (
    <div className="min-h-full">
      <TopBar title="Meine Bestellungen" subtitle="letzte 4 Stunden" back="/bedienung" />
      <main className="mx-auto max-w-3xl p-4">
        {orders === null ? <Loading /> : <OrderHistory catalog={catalog} orders={orders} onChanged={load} showPlace />}
      </main>
    </div>
  );
}

export function WaiterApp() {
  const { catalog, error } = useCatalog();
  if (!catalog) return <NoCatalog error={error} />;
  return (
    <Routes>
      <Route index element={<AreaPicker catalog={catalog} />} />
      <Route path="meine" element={<MyOrders catalog={catalog} />} />
      <Route path="gang/:areaId" element={<TablePicker catalog={catalog} />} />
      <Route path="tisch/:tableId" element={<TableOrder catalog={catalog} />} />
      <Route path="tisch/:tableId/protokoll" element={<TableProtocol catalog={catalog} />} />
      <Route path="tisch/:tableId/verlauf" element={<OldHistoryRedirect />} />
    </Routes>
  );
}
