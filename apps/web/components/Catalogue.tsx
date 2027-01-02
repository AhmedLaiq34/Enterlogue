"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  Package,
  Plus,
  Users,
} from "lucide-react";
import {
  api,
  fromPkr,
  money,
  sendJson,
  toPkr,
  type Catalog,
  type Party,
  type Product,
} from "../lib/api";
import { useCan } from "../lib/session";
import { errorMessage } from "../lib/errorMessage";

type CatalogueKind = "product" | "party";

function CataloguePanel({
  kind,
  token,
  catalog,
  onChanged,
}: {
  kind: CatalogueKind;
  token: string;
  catalog: Catalog;
  onChanged: () => Promise<void>;
}) {
  const isProduct = kind === "product";
  const writes = useCan("catalogue.write");
  const path = isProduct ? "/api/products" : "/api/parties";
  const [editing, setEditing] = useState<Product | Party | null>(null);
  const product = editing && "unit" in editing ? editing : null;
  const [asking, setAsking] = useState<string | null>(null); // the record to retire, asked once more
  const [retired, setRetired] = useState<(Product | Party)[] | null>(null); // null until asked for
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState("");
  const [error, setError] = useState("");
  const count = isProduct ? catalog.products.length : catalog.parties.length;
  const label = isProduct ? "product" : "party";

  const loadRetired = async () => {
    const gone = await api<Catalog>(token, "/api/catalog?retired=true");
    setRetired(isProduct ? gone.products : gone.parties);
  };
  useEffect(() => setAsking(null), [catalog]);
  async function setUse(record: Product | Party, out: boolean) {
    if (busy) return;
    setBusy(true);
    setSuccess("");
    setError("");
    try {
      await api(token, `${path}/${record.id}/retired`, sendJson("PUT", { version: record.version, retired: out }));
      setSuccess(out ? `${record.name} is retired. Its history stays.` : `${record.name} is back in use.`);
      setEditing(null);
      if (retired) await loadRetired();
      await onChanged();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  const actions = (record: Product | Party) =>
    writes && (
      <td>
        <div className="toolbar">
          <button
            type="button"
            className="btn quiet"
            disabled={busy}
            aria-label={`Edit ${record.name}`}
            onClick={() => {
              setEditing(record);
              setSuccess("");
              setError("");
            }}
          >
            Edit
          </button>
          <button
            type="button"
            className={`btn ${asking === record.id ? "primary" : "quiet"}`}
            disabled={busy}
            aria-label={asking === record.id ? `Yes, retire ${record.name}` : `Retire ${record.name}`}
            onClick={() => (asking === record.id ? void setUse(record, true) : setAsking(record.id))}
          >
            {asking === record.id ? "Yes, retire" : "Retire"}
          </button>
        </div>
      </td>
    );

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const value = (name: string) => String(fields.get(name) ?? "").trim();
    const name = value("name");
    const aliases = value("aliases")
      .split(",")
      .map((alias) => alias.trim())
      .filter(Boolean);
    setSuccess("");
    setError("");
    if (!name || (isProduct && !editing && !value("unit"))) {
      setError(
        isProduct ? "Enter a product name and a unit." : "Enter a party name.",
      );
      return;
    }
    const price = isProduct ? fromPkr(value("price")) : null;
    if (isProduct && price === null) {
      setError(
        "Enter a nonnegative sale price in PKR with up to two decimal places.",
      );
      return;
    }
    setBusy(true);
    try {
      const common = isProduct
        ? { name, aliases, sale_price_paisa: price, reorder_level: value("reorder") || null }
        : { name, aliases };
      if (editing) {
        await api(token, `${path}/${editing.id}`, sendJson("PUT", { ...common, version: editing.version }));
        setEditing(null);
        setSuccess(`Saved ${name}.`);
      } else {
        await api(
          token,
          path,
          sendJson("POST", isProduct ? { ...common, unit: value("unit") } : { ...common, role: value("role") }),
        );
        form.reset();
        setSuccess(`Added ${name} to the catalogue.`);
      }
      try {
        await onChanged();
      } catch (refreshError) {
        setError(
          `The catalogue could not refresh. ${errorMessage(refreshError)}`,
        );
      }
    } catch (createError) {
      setError(errorMessage(createError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={writes ? "tool-grid" : undefined}>
      {writes && <section className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">Shop setup</p>
            <h2 className="section-title">{editing ? `Edit ${editing.name}` : `Add a ${label}`}</h2>
          </div>
          {isProduct ? (
            <Package size={22} aria-hidden="true" />
          ) : (
            <Users size={22} aria-hidden="true" />
          )}
        </div>
        <form className="stack" onSubmit={create} key={editing?.id ?? "new"}>
          <label className="field">
            {isProduct ? "Product name" : "Party name"}
            <input
              name="name"
              defaultValue={editing?.name}
              placeholder={
                isProduct ? "e.g. Full Cream Milk 1 L" : "e.g. Aslam"
              }
              required
              disabled={busy}
            />
          </label>
          {isProduct ? (
            <div className="fields">
              <label className="field">
                Base unit
                <input
                  name="unit"
                  defaultValue={product?.unit}
                  placeholder="e.g. bottle"
                  required
                  disabled={busy || !!editing}
                />
              </label>
              <label className="field">
                Sale price (PKR)
                <input
                  name="price"
                  defaultValue={product ? toPkr(product.sale_price_paisa) : undefined}
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  required
                  disabled={busy}
                />
              </label>
              <label className="field">
                Tell me when stock falls to (optional)
                <input
                  name="reorder"
                  inputMode="decimal"
                  defaultValue={product?.reorder_level ?? undefined}
                  placeholder="e.g. 5"
                  disabled={busy}
                />
              </label>
            </div>
          ) : (
            <label className="field">
              Party role
              <select name="role" disabled={busy || !!editing} defaultValue={editing && "role" in editing ? editing.role : undefined}>
                <option value="customer">Customer</option>
                <option value="supplier">Supplier</option>
              </select>
            </label>
          )}
          <label className="field">
            Aliases (optional)
            <input
              name="aliases"
              defaultValue={editing?.aliases.join(", ")}
              placeholder={
                isProduct ? "e.g. milk, doodh" : "Other names used in the shop"
              }
              disabled={busy}
            />
            <small>Separate multiple names with commas.</small>
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {success && (
            <p className="notice" role="status">
              {success}
            </p>
          )}
          <div className="toolbar">
            <button className="btn primary" type="submit" disabled={busy}>
              {!editing && <Plus size={16} aria-hidden="true" />}
              {busy ? "Saving…" : editing ? "Save changes" : `Add ${label}`}
            </button>
            {editing && (
              <button className="btn secondary" type="button" disabled={busy} onClick={() => setEditing(null)}>
                Cancel
              </button>
            )}
          </div>
        </form>
      </section>}
      <section className="card">
        <div className="card-head">
          <h2 className="section-title">
            {isProduct ? "Product list" : "Party list"}
          </h2>
          <span className="badge">{count}</span>
        </div>
        {count === 0 ? (
          <p className="empty">
            {isProduct
              ? "Your products will appear here."
              : "Your customers and suppliers will appear here."}
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  {isProduct ? (
                    <>
                      <th scope="col">Unit</th>
                      <th scope="col">Sale price</th>
                    </>
                  ) : (
                    <th scope="col">Role</th>
                  )}
                  <th scope="col">Aliases</th>
                  {writes && <th scope="col">Change</th>}
                </tr>
              </thead>
              <tbody>
                {isProduct
                  ? catalog.products.map((product) => (
                      <tr key={product.id}>
                        <th scope="row">{product.name}</th>
                        <td>{product.unit}</td>
                        <td>{money(product.sale_price_paisa)}</td>
                        <td>{product.aliases.join(", ") || "—"}</td>
                        {actions(product)}
                      </tr>
                    ))
                  : catalog.parties.map((party) => (
                      <tr key={party.id}>
                        <th scope="row">{party.name}</th>
                        <td>
                          {party.role === "supplier" ? "Supplier" : "Customer"}
                        </td>
                        <td>{party.aliases.join(", ") || "—"}</td>
                        {actions(party)}
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
        )}
        {writes && (
          <div className="retired">
            <button
              type="button"
              className="text-btn"
              aria-expanded={!!retired}
              onClick={() =>
                retired ? setRetired(null) : void loadRetired().catch((cause) => setError(errorMessage(cause)))
              }
            >
              {retired ? "Hide retired" : "Show retired"}
            </button>
            {retired?.length === 0 && <p className="empty">Nothing is retired.</p>}
            {retired && retired.length > 0 && (
              <ul className="followups" aria-label="Retired">
                {retired.map((record) => (
                  <li key={record.id}>
                    <span dir="auto">{record.name}</span>
                    <button type="button" className="btn secondary" disabled={busy} onClick={() => void setUse(record, false)}>
                      Bring back
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

export function Catalogue({
  kind,
  setKind,
  token,
  catalog,
  onChanged,
}: {
  kind: CatalogueKind;
  setKind: (kind: CatalogueKind) => void;
  token: string;
  catalog: Catalog;
  onChanged: () => Promise<void>;
}) {
  return (
    <div className="stack">
      <div
        className="toolbar catalog-tabs"
        role="group"
        aria-label="Catalogue section"
      >
        <button
          className={`btn ${kind === "product" ? "primary" : "secondary"}`}
          aria-pressed={kind === "product"}
          onClick={() => setKind("product")}
        >
          <Package size={16} aria-hidden="true" />
          Products
        </button>
        <button
          className={`btn ${kind === "party" ? "primary" : "secondary"}`}
          aria-pressed={kind === "party"}
          onClick={() => setKind("party")}
        >
          <Users size={16} aria-hidden="true" />
          Customers &amp; suppliers
        </button>
      </div>
      {(["product", "party"] as const).map((section) => (
        <div hidden={kind !== section} key={section}>
          <CataloguePanel
            kind={section}
            token={token}
            catalog={catalog}
            onChanged={onChanged}
          />
        </div>
      ))}
    </div>
  );
}
