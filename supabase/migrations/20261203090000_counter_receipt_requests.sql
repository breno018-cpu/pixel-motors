-- Fila pública de pré-preenchimento de Nota de Balcão (sem senha para envio de rascunho; conferência e emissão restritas à equipe autenticada)
CREATE TABLE IF NOT EXISTS public.counter_receipt_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'em_revisao', 'emitida', 'cancelada')),
  requester_name TEXT,
  store_id TEXT,
  store_name TEXT,
  customer_name TEXT NOT NULL,
  customer_document TEXT,
  customer_phone TEXT,
  customer_address TEXT,
  customer_neighborhood TEXT,
  customer_cep TEXT,
  customer_city TEXT,
  customer_uf TEXT,
  product_code TEXT,
  product_description TEXT NOT NULL,
  product_color TEXT,
  product_serial TEXT,
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_value NUMERIC(12, 2) NOT NULL DEFAULT 0,
  payment_method TEXT,
  notes TEXT,
  emitted_receipt_number TEXT,
  access_token TEXT,
  reviewed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS counter_receipt_requests_status_created_idx
  ON public.counter_receipt_requests (status, created_at DESC);

ALTER TABLE public.counter_receipt_requests ENABLE ROW LEVEL SECURITY;

GRANT INSERT ON public.counter_receipt_requests TO anon, authenticated;
GRANT SELECT, UPDATE, DELETE ON public.counter_receipt_requests TO authenticated;
GRANT ALL ON public.counter_receipt_requests TO service_role;

DROP POLICY IF EXISTS "anon_insert_counter_receipt_requests" ON public.counter_receipt_requests;
CREATE POLICY "anon_insert_counter_receipt_requests"
  ON public.counter_receipt_requests
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (status = 'pendente');

DROP POLICY IF EXISTS "auth_manage_counter_receipt_requests" ON public.counter_receipt_requests;
CREATE POLICY "auth_manage_counter_receipt_requests"
  ON public.counter_receipt_requests
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);
