import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LogOut, Phone, Star } from "lucide-react";
import { portalApi, publicApi } from "../../lib/api";
import { useCustomerAuth } from "../../lib/auth";
import { fmtDate } from "../../lib/format";
import { errorText, toast } from "../../lib/toast";
import { Button, ErrorState, Field, Input, Modal, PageLoader, Select, Textarea, Toggle, cn } from "../../components/ui";
import { darkCard, usePortalMe } from "./usePortal";

export default function PortalProfile() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const logout = useCustomerAuth((s) => s.logout);
  const { data, isLoading, error } = usePortalMe();
  const { data: menu } = useQuery({
    queryKey: ["portal-menu"],
    queryFn: () => publicApi.get<{ items: { id: string; name: string; category: string; emoji: string }[] }>("/portal/menu"),
  });
  const [form, setForm] = useState({ name: "", date_of_birth: "", preferred_product_id: "", whatsapp_opt_in: false });
  const [saving, setSaving] = useState(false);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [sendingFb, setSendingFb] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (data) {
      const c = data.customer;
      setForm({ name: c.name, date_of_birth: c.date_of_birth ?? "", preferred_product_id: c.preferred_product_id ?? "", whatsapp_opt_in: c.whatsapp_opt_in });
    }
  }, [data]);

  if (isLoading) return <PageLoader />;
  if (error || !data) return <ErrorState error={error} />;
  const c = data.customer;
  const dirty = form.name !== c.name || form.date_of_birth !== (c.date_of_birth ?? "") || form.preferred_product_id !== (c.preferred_product_id ?? "") || form.whatsapp_opt_in !== c.whatsapp_opt_in;

  const save = async () => {
    setSaving(true);
    try {
      await portalApi.patch("/portal/me", {
        name: form.name.trim(),
        date_of_birth: form.date_of_birth || null,
        preferred_product_id: form.preferred_product_id || null,
        whatsapp_opt_in: form.whatsapp_opt_in,
      });
      toast.success("Profile updated");
      qc.invalidateQueries({ queryKey: ["portal-me"] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Profile</h1>
        <p className="text-sm text-stone-400">{c.customer_code} · member since {fmtDate(c.created_at)}</p>
      </div>

      <div className={cn(darkCard, "space-y-4 p-5")}>
        <Field label={<span className="text-stone-300">Name</span>}><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label={<span className="text-stone-300">Mobile</span>}>
          <div className="flex h-12 items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3.5 text-stone-400"><Phone className="h-4 w-4" /> +91 {c.phone}</div>
        </Field>
        <Field label={<span className="text-stone-300">Birthday 🎂</span>} hint={<span className="text-stone-500">We'll add a treat to your wallet on your birthday</span>}>
          <Input type="date" value={form.date_of_birth} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setForm({ ...form, date_of_birth: e.target.value })} />
        </Field>
        <Field label={<span className="text-stone-300">Favourite drink</span>}>
          <Select value={form.preferred_product_id} onChange={(e) => setForm({ ...form, preferred_product_id: e.target.value })}>
            <option value="">Not set</option>
            {menu?.items.map((m) => <option key={m.id} value={m.id}>{m.emoji} {m.name}</option>)}
          </Select>
        </Field>
        <div className="rounded-2xl bg-white/5 p-4 [&_span]:text-stone-200">
          <Toggle checked={form.whatsapp_opt_in} onChange={(v) => setForm({ ...form, whatsapp_opt_in: v })} label="WhatsApp updates" description="Reward alerts, birthday wishes and offers" />
        </div>
        <Button className="w-full" size="lg" disabled={!dirty || form.name.trim().length < 2} loading={saving} onClick={save}>Save changes</Button>
      </div>

      <div className={cn(darkCard, "space-y-3 p-5")}>
        <h2 className="font-semibold text-gold-200">How was your last visit?</h2>
        <div className="flex justify-center gap-2">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} onClick={() => setRating(n)} aria-label={`${n} stars`}>
              <Star className={cn("h-9 w-9 transition", n <= rating ? "fill-gold-400 text-gold-400" : "text-stone-600")} />
            </button>
          ))}
        </div>
        {rating > 0 && (
          <>
            <Textarea placeholder="Tell us more (optional)" value={comment} onChange={(e) => setComment(e.target.value)} />
            <Button className="w-full" loading={sendingFb} onClick={async () => {
              setSendingFb(true);
              try {
                await portalApi.post("/portal/me/feedback", { rating, comment: comment.trim() || null });
                toast.success("Thank you for your feedback! ☕");
                setRating(0);
                setComment("");
              } catch (e) {
                toast.error(errorText(e));
              } finally {
                setSendingFb(false);
              }
            }}>Send feedback</Button>
          </>
        )}
      </div>

      <div className={cn(darkCard, "divide-y divide-white/5")}>
        <button onClick={() => { logout(); qc.clear(); nav("/my/login", { replace: true }); }} className="flex w-full items-center gap-3 p-4 text-left">
          <LogOut className="h-5 w-5 text-stone-400" /> Log out
        </button>
        <button onClick={() => setConfirmDelete(true)} disabled={!!c.deletion_requested_at} className="w-full p-4 text-left text-sm text-red-400 disabled:text-stone-500">
          {c.deletion_requested_at ? `Deletion requested on ${fmtDate(c.deletion_requested_at)}. The shop will process it soon.` : "Delete my data"}
        </button>
      </div>

      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        size="sm"
        title="Delete your data?"
        footer={
          <>
            <Button variant="outline" className="flex-1" onClick={() => setConfirmDelete(false)}>Keep my card</Button>
            <Button variant="danger" className="flex-1" onClick={async () => {
              try {
                await portalApi.post("/portal/me/delete-request");
                toast.success("Request sent to The Tea House");
                qc.invalidateQueries({ queryKey: ["portal-me"] });
              } catch (e) {
                toast.error(errorText(e));
              }
              setConfirmDelete(false);
            }}>Request deletion</Button>
          </>
        }
      >
        <p className="text-sm text-stone-600">Your stamps and unused rewards will be lost. The shop will remove your personal details after reviewing the request.</p>
      </Modal>
    </div>
  );
}
