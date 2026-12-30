import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp } from "lucide-react";
import { api } from "../lib/api";
import { errorText, toast } from "../lib/toast";
import type { CustomerSummary, Product } from "../lib/types";
import { Button, Field, Input, Modal, Select, Toggle } from "./ui";

export function RegisterCustomerModal({
  open, onClose, initialPhone = "", onDone,
}: {
  open: boolean; onClose: () => void; initialPhone?: string; onDone: (c: CustomerSummary, created: boolean) => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState(initialPhone);
  const [optIn, setOptIn] = useState(true);
  const [more, setMore] = useState(false);
  const [dob, setDob] = useState("");
  const [fav, setFav] = useState("");
  const [referral, setReferral] = useState("");
  const [busy, setBusy] = useState(false);
  const { data: products } = useQuery({ queryKey: ["products"], queryFn: () => api.get<{ items: Product[] }>("/products"), enabled: open });

  useEffect(() => {
    if (open) {
      setName("");
      setPhone(initialPhone);
      setOptIn(true);
      setMore(false);
      setDob("");
      setFav("");
      setReferral("");
    }
  }, [open, initialPhone]);

  const phoneDigits = phone.replace(/\D/g, "").slice(-10);
  const valid = name.trim().length >= 2 && /^[6-9]\d{9}$/.test(phoneDigits);

  const submit = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ created: boolean; customer: CustomerSummary }>("/customers", {
        name: name.trim(),
        phone: phoneDigits,
        whatsapp_opt_in: optIn,
        date_of_birth: dob || null,
        preferred_product_id: fav || null,
        referral_code: referral.trim() || null,
      });
      if (res.created) toast.success(`${res.customer.name} registered · ${res.customer.customer_code}`);
      else toast.info(`This number already belongs to ${res.customer.name}`);
      onDone(res.customer, res.created);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New customer"
      footer={
        <Button size="lg" className="w-full" disabled={!valid} loading={busy} onClick={submit}>
          Register customer
        </Button>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) submit();
        }}
      >
        <Field label="Mobile number">
          <Input inputMode="numeric" autoComplete="off" placeholder="10-digit mobile" value={phone} onChange={(e) => setPhone(e.target.value)} autoFocus={!initialPhone} />
        </Field>
        <Field label="Name">
          <Input placeholder="Customer's name" value={name} onChange={(e) => setName(e.target.value)} autoFocus={!!initialPhone} />
        </Field>
        <div className="rounded-xl bg-cream px-4 py-3">
          <Toggle
            checked={optIn}
            onChange={setOptIn}
            label="Customer agrees to WhatsApp messages"
            description="Ask first. Used for reward alerts and offers; they can opt out any time."
          />
        </div>
        <button type="button" onClick={() => setMore(!more)} className="flex items-center gap-1 text-sm font-medium text-gold-700">
          {more ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />} Optional details
        </button>
        {more && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Birthday">
              <Input type="date" value={dob} onChange={(e) => setDob(e.target.value)} max={new Date().toISOString().slice(0, 10)} />
            </Field>
            <Field label="Favourite item">
              <Select value={fav} onChange={(e) => setFav(e.target.value)}>
                <option value="">—</option>
                {products?.items.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (₹{p.selling_price_paise / 100})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Referred by (friend's mobile number)" hint="The referral code is the friend's mobile number" className="sm:col-span-2">
              <Input placeholder="e.g. 98765 43210" inputMode="tel" value={referral} onChange={(e) => setReferral(e.target.value)} />
            </Field>
          </div>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
