import { useState, useRef, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import {
  CheckCircle2,
  Send,
  FileText,
  Loader2,
  Building2,
  User,
  Bike,
  RotateCcw,
  Lock,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { verifyExclusiveAccessToken } from '@/lib/counterReceiptCloudSync';

const EXCLUSIVE_STORE_OPTIONS = [
  { id: 'moc', label: 'Montes Claros (Shineray)', name: 'L1MA MOTORS MONTES CLAROS' },
  { id: 'multimarcas', label: 'L1MA Motors Multimarcas / Elétricas', name: 'L1MA MOTORS MULTIMARCAS' },
  { id: 'div', label: 'Divinópolis', name: 'L1MA MOTORS DIVINOPOLIS' },
];

function onlyDigits(v: string): string {
  return (v || '').replace(/\D/g, '');
}

function formatCpfCnpj(raw: string): string {
  const d = onlyDigits(raw).slice(0, 14);
  if (d.length <= 11) {
    return d
      .replace(/^(\d{3})(\d)/, '$1.$2')
      .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
      .replace(/\.(\d{3})(\d)/, '.$1-$2');
  }
  return d
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2')
    .replace(/(\d{4})(\d)/, '$1-$2');
}

function formatPhoneBr(raw: string): string {
  const d = onlyDigits(raw).slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

function formatCep(raw: string): string {
  const d = onlyDigits(raw).slice(0, 8);
  return d.length <= 5 ? d : `${d.slice(0, 5)}-${d.slice(5)}`;
}

export default function CounterReceiptPublicRequest() {
  const { token } = useParams<{ token?: string }>();
  const { toast } = useToast();

  const [accessState, setAccessState] = useState<'checking' | 'authorized' | 'denied'>('checking');

  useEffect(() => {
    let active = true;
    setAccessState('checking');
    verifyExclusiveAccessToken(token)
      .then((ok) => {
        if (!active) return;
        setAccessState(ok ? 'authorized' : 'denied');
      })
      .catch(() => {
        if (!active) return;
        setAccessState('denied');
      });
    return () => {
      active = false;
    };
  }, [token]);

  const [storeId, setStoreId] = useState(EXCLUSIVE_STORE_OPTIONS[1].id);
  const [requesterName, setRequesterName] = useState('');

  const [customerName, setCustomerName] = useState('');
  const [customerDocument, setCustomerDocument] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerCep, setCustomerCep] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [customerNeighborhood, setCustomerNeighborhood] = useState('');
  const [customerCity, setCustomerCity] = useState('MONTES CLAROS');
  const [customerUf, setCustomerUf] = useState('MG');

  const [productCode, setProductCode] = useState('001');
  const [productDescription, setProductDescription] = useState('');
  const [productColor, setProductColor] = useState('');
  const [productSerial, setProductSerial] = useState('');
  const [quantity, setQuantity] = useState<number>(1);
  const [unitValue, setUnitValue] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState('À Vista - Dinheiro / PIX');
  const [notes, setNotes] = useState('VEÍCULO ENTREGUE E QUITADO NO ATO.');

  const [isLookingUpCnpj, setIsLookingUpCnpj] = useState(false);
  const [isLookingUpCep, setIsLookingUpCep] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  const lastCnpjRef = useRef('');
  const lastCepRef = useRef('');

  const handleDocumentChange = (raw: string) => {
    const formatted = formatCpfCnpj(raw);
    setCustomerDocument(formatted);
    const digits = onlyDigits(formatted);
    if (digits.length !== 14) {
      if (digits.length < 14) lastCnpjRef.current = '';
      return;
    }
    if (digits === lastCnpjRef.current) return;
    lastCnpjRef.current = digits;

    setIsLookingUpCnpj(true);
    fetch(`https://brasilapi.com.br/api/cnpj/v1/${digits}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data?.razao_social) return;
        setCustomerName(String(data.razao_social).trim().toUpperCase());
        const addr = [
          [data.descricao_tipo_de_logradouro, data.logradouro].filter(Boolean).join(' ').trim(),
          data.numero,
          data.complemento,
        ]
          .filter(Boolean)
          .join(', ')
          .toUpperCase();
        if (addr) setCustomerAddress(addr);
        if (data.bairro) setCustomerNeighborhood(String(data.bairro).trim().toUpperCase());
        if (data.municipio) setCustomerCity(String(data.municipio).trim().toUpperCase());
        if (data.uf) setCustomerUf(String(data.uf).trim().toUpperCase().slice(0, 2));
        const cepD = onlyDigits(data.cep || '');
        if (cepD.length === 8) {
          setCustomerCep(`${cepD.slice(0, 5)}-${cepD.slice(5)}`);
          lastCepRef.current = cepD;
        }
        if (data.ddd_telefone_1 && !customerPhone.trim()) {
          setCustomerPhone(formatPhoneBr(data.ddd_telefone_1));
        }
        toast({ title: 'CNPJ preenchido automaticamente!' });
      })
      .catch(() => {})
      .finally(() => setIsLookingUpCnpj(false));
  };

  const handleCepChange = (raw: string) => {
    const formatted = formatCep(raw);
    setCustomerCep(formatted);
    const digits = onlyDigits(formatted);
    if (digits.length !== 8) {
      lastCepRef.current = '';
      return;
    }
    if (digits === lastCepRef.current) return;
    lastCepRef.current = digits;

    setIsLookingUpCep(true);
    fetch(`https://viacep.com.br/ws/${digits}/json/`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data || data.erro) return;
        if (data.logradouro && !customerAddress.trim()) setCustomerAddress(String(data.logradouro).toUpperCase());
        if (data.bairro) setCustomerNeighborhood(String(data.bairro).toUpperCase());
        if (data.localidade) setCustomerCity(String(data.localidade).toUpperCase());
        if (data.uf) setCustomerUf(String(data.uf).toUpperCase().slice(0, 2));
      })
      .catch(() => {})
      .finally(() => setIsLookingUpCep(false));
  };

  const handleReset = () => {
    setSubmittedId(null);
    setCustomerName('');
    setCustomerDocument('');
    setCustomerPhone('');
    setCustomerCep('');
    setCustomerAddress('');
    setCustomerNeighborhood('');
    setProductDescription('');
    setProductColor('');
    setProductSerial('');
    setQuantity(1);
    setUnitValue(0);
    lastCnpjRef.current = '';
    lastCepRef.current = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim() || !productDescription.trim()) {
      toast({
        title: 'Campos obrigatórios',
        description: 'Preencha o Nome/Razão Social do cliente e a Descrição do produto.',
        variant: 'destructive',
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const storeOpt = EXCLUSIVE_STORE_OPTIONS.find((s) => s.id === storeId) || EXCLUSIVE_STORE_OPTIONS[0];
      const { data, error } = await (supabase as any)
        .from('counter_receipt_requests')
        .insert({
          status: 'pendente',
          requester_name: requesterName.trim() || 'Equipe Autorizada',
          store_id: storeOpt.id,
          store_name: storeOpt.name,
          customer_name: customerName.trim().toUpperCase(),
          customer_document: customerDocument.trim(),
          customer_phone: customerPhone.trim(),
          customer_address: customerAddress.trim().toUpperCase(),
          customer_neighborhood: customerNeighborhood.trim().toUpperCase(),
          customer_cep: customerCep.trim(),
          customer_city: customerCity.trim().toUpperCase(),
          customer_uf: customerUf.trim().toUpperCase().slice(0, 2),
          product_code: (productCode.trim() || '001').padStart(3, '0').slice(-3),
          product_description: productDescription.trim().toUpperCase(),
          product_color: productColor.trim().toUpperCase(),
          product_serial: productSerial.trim().toUpperCase(),
          quantity: Math.max(1, Number(quantity) || 1),
          unit_value: Math.max(0, Number(unitValue) || 0),
          payment_method: paymentMethod.trim(),
          notes: notes.trim(),
          access_token: token || '',
        })
        .select('id')
        .single();

      if (error) {
        throw new Error(error.message || 'Erro ao enviar dados para faturamento.');
      }

      setSubmittedId(data?.id || 'ok');
      toast({
        title: 'Ficha enviada para faturamento!',
        description: 'Os dados já estão disponíveis na fila de conferência da Diretoria.',
      });
    } catch (err: any) {
      toast({
        title: 'Não foi possível enviar',
        description: err?.message || 'Verifique a conexão e tente novamente.',
        variant: 'destructive',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (accessState === 'checking') {
    return (
      <div className="min-h-screen bg-muted/30 flex items-center justify-center p-4">
        <Card className="w-full max-w-sm rounded-2xl border shadow-sm">
          <CardContent className="p-6 text-center space-y-3">
            <Loader2 className="w-7 h-7 animate-spin text-primary mx-auto" />
            <p className="text-xs font-medium text-muted-foreground">Validando acesso exclusivo...</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (accessState === 'denied') {
    return (
      <div className="min-h-screen bg-muted/30 flex items-center justify-center p-4">
        <Card className="w-full max-w-md rounded-2xl border shadow-sm">
          <CardContent className="p-6 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-600 flex items-center justify-center mx-auto">
              <Lock className="w-6 h-6" />
            </div>
            <h2 className="text-base font-bold text-foreground">Acesso Exclusivo Restrito</h2>
            <p className="text-xs text-muted-foreground">
              Este link exclusivo é inválido, expirou ou foi revogado pela Diretoria. Solicite um novo link atualizado para preencher os dados de faturamento.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (submittedId) {
    return (
      <div className="min-h-screen bg-muted/30 flex items-center justify-center p-4">
        <Card className="w-full max-w-md rounded-2xl border shadow-sm">
          <CardContent className="p-6 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 text-emerald-600 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-foreground">Dados Enviados para Faturamento!</h2>
              <p className="text-xs text-muted-foreground">
                A ficha de <strong>{customerName}</strong> foi salva com segurança. A Diretoria fará a conferência final e emitirá o documento.
              </p>
            </div>
            <Button onClick={handleReset} className="w-full gap-2">
              <RotateCcw className="w-4 h-4" />
              Enviar Nova Ficha
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-muted/30 py-6 px-4">
      <div className="max-w-3xl mx-auto space-y-4">
        <div className="flex items-center gap-3 px-1">
          <div className="w-10 h-10 rounded-xl bg-primary text-primary-foreground flex items-center justify-center shadow-xs">
            <FileText className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-foreground">Ficha de Faturamento</h1>
            <p className="text-xs text-muted-foreground">
              Preencha os dados do destinatário e do veículo para conferência e emissão final pela Diretoria.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <Card className="rounded-2xl border shadow-xs">
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <Building2 className="w-4 h-4 text-primary" />
                Unidade &amp; Responsável
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Loja / Unidade</Label>
                <Select value={storeId} onValueChange={setStoreId}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {EXCLUSIVE_STORE_OPTIONS.map((s) => (
                      <SelectItem key={s.id} value={s.id} className="text-xs">
                        {s.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Seu Nome (Responsável)</Label>
                <Input
                  value={requesterName}
                  onChange={(e) => setRequesterName(e.target.value)}
                  placeholder="Ex: Mariana / João"
                  className="h-9 text-xs"
                />
              </div>
            </CardContent>
          </Card>

          <Card className="rounded-2xl border shadow-xs">
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <User className="w-4 h-4 text-primary" />
                Dados do Cliente / Destinatário
              </CardTitle>
              <CardDescription className="text-xs">
                Digite um CNPJ (14 dígitos) ou CEP (8 dígitos) para preencher automaticamente.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 pt-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs flex items-center justify-between">
                  <span>CPF / CNPJ</span>
                  {isLookingUpCnpj && <span className="text-[10px] text-primary">Consultando CNPJ...</span>}
                </Label>
                <Input
                  value={customerDocument}
                  onChange={(e) => handleDocumentChange(e.target.value)}
                  placeholder="000.000.000-00 ou 00.000.000/0000-00"
                  maxLength={18}
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Telefone / WhatsApp</Label>
                <Input
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(formatPhoneBr(e.target.value))}
                  placeholder="(38) 99999-0000"
                  maxLength={15}
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs">Nome Completo / Razão Social *</Label>
                <Input
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Nome completo ou razão social"
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs flex items-center justify-between">
                  <span>CEP</span>
                  {isLookingUpCep && <span className="text-[10px] text-primary">Buscando...</span>}
                </Label>
                <Input
                  value={customerCep}
                  onChange={(e) => handleCepChange(e.target.value)}
                  placeholder="39400-000"
                  maxLength={9}
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Bairro</Label>
                <Input
                  value={customerNeighborhood}
                  onChange={(e) => setCustomerNeighborhood(e.target.value)}
                  placeholder="Centro"
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs">Endereço (Rua, Nº)</Label>
                <Input
                  value={customerAddress}
                  onChange={(e) => setCustomerAddress(e.target.value)}
                  placeholder="Rua Exemplo, 100"
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Cidade</Label>
                <Input
                  value={customerCity}
                  onChange={(e) => setCustomerCity(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">UF</Label>
                <Input
                  value={customerUf}
                  onChange={(e) => setCustomerUf(e.target.value.toUpperCase().slice(0, 2))}
                  maxLength={2}
                  className="h-9 text-xs"
                />
              </div>
            </CardContent>
          </Card>

          <Card className="rounded-2xl border shadow-xs">
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <Bike className="w-4 h-4 text-primary" />
                Produto / Motocicleta &amp; Valores
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-2 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5 sm:col-span-3">
                <Label className="text-xs">Descrição do Produto / Moto *</Label>
                <Textarea
                  required
                  rows={2}
                  value={productDescription}
                  onChange={(e) => setProductDescription(e.target.value)}
                  placeholder="Ex: MOTO ELÉTRICA QUATRO E 500W — BATERIA DE LÍTIO"
                  className="text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Código</Label>
                <Input
                  value={productCode}
                  onChange={(e) => setProductCode(e.target.value)}
                  maxLength={6}
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Cor</Label>
                <Input
                  value={productColor}
                  onChange={(e) => setProductColor(e.target.value)}
                  placeholder="PRETA / BRANCA"
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Nº do Motor / Chassi</Label>
                <Input
                  value={productSerial}
                  onChange={(e) => setProductSerial(e.target.value)}
                  placeholder="Número do motor/chassi"
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Quantidade</Label>
                <Input
                  type="number"
                  min={1}
                  value={quantity}
                  onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Valor Unitário (R$)</Label>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={unitValue || ''}
                  onChange={(e) => setUnitValue(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="3990.00"
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Forma de Pagamento</Label>
                <Input
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1.5 sm:col-span-3">
                <Label className="text-xs">Observações</Label>
                <Input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
            </CardContent>
          </Card>

          <Button type="submit" disabled={isSubmitting} className="w-full h-11 rounded-xl font-bold gap-2">
            {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {isSubmitting ? 'Enviando para faturamento...' : 'Enviar para Faturamento'}
          </Button>
        </form>
      </div>
    </div>
  );
}
