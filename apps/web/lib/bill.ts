// A sale's bill as a PDF. It is drawn by the browser, which shapes Urdu names correctly, and placed in the file as
// one picture, so no PDF library and no font file is needed.
import { money, tenderLabel, type ReceiptRecord } from "./api.ts";

const WIDTH = 800;
const EDGE = 56;

export const billNumber = (eventId: string) => eventId.slice(0, 8).toUpperCase();

function wrap(pen: CanvasRenderingContext2D, text: string, width: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const longer = line ? line + " " + word : word;
    if (line && pen.measureText(longer).width > width) {
      lines.push(line);
      line = word;
    } else line = longer;
  }
  return [...lines, line];
}

// Draws the bill and returns its height. Called once to measure and once to draw.
function draw(pen: CanvasRenderingContext2D, bill: ReceiptRecord) {
  const right = WIDTH - EDGE;
  const font = (size: number, weight = 400) => {
    pen.font = `${weight} ${size}px "DM Sans", "Noto Nastaliq Urdu", "Noto Naskh Arabic", sans-serif`;
  };
  const put = (text: string, x: number, y: number, align: CanvasTextAlign = "left") => {
    pen.textAlign = align;
    pen.fillText(text, x, y);
  };
  const rule = (y: number) => {
    pen.fillStyle = "#dcded3";
    pen.fillRect(EDGE, y, right - EDGE, 2);
    pen.fillStyle = "#233328";
  };
  let y = 92;
  pen.fillStyle = "#254d39";
  font(40, 700);
  for (const line of wrap(pen, bill.shop_name, right - EDGE)) {
    put(line, EDGE, y);
    y += 48;
  }
  pen.fillStyle = "#58685d";
  font(22);
  put(`Bill ${billNumber(bill.event_id)}`, EDGE, y);
  put(bill.business_date, right, y, "right");
  y += 46;
  pen.fillStyle = "#233328";
  if (bill.party_name) {
    font(26, 600);
    for (const line of wrap(pen, bill.party_name, right - EDGE)) {
      put(line, EDGE, y);
      y += 36;
    }
  }
  rule(y);
  y += 44;
  for (const item of bill.lines) {
    font(24, 600);
    const names = wrap(pen, item.name, 440);
    put(money(item.net_paisa + item.discount_paisa), right, y, "right");
    for (const line of names) {
      put(line, EDGE, y);
      y += 32;
    }
    pen.fillStyle = "#58685d";
    font(21);
    put(`${item.quantity} ${item.unit} × ${money(item.unit_price_paisa)}`, EDGE, y);
    pen.fillStyle = "#233328";
    y += 46;
  }
  rule(y - 14);
  y += 30;
  const rows: [string, number, boolean?][] = [
    ...(bill.discount_paisa ? ([["Discount", -bill.discount_paisa]] as [string, number][]) : []),
    ["Total", bill.total_paisa, true],
    ...bill.payments.map((p): [string, number] => [`Paid by ${tenderLabel(p.tender).toLowerCase()}`, p.amount_paisa]),
    ["Balance on this bill", bill.due_paisa, true],
  ];
  for (const [label, paisa, strong] of rows) {
    font(strong ? 27 : 23, strong ? 700 : 400);
    put(label, EDGE, y);
    put(paisa < 0 ? "−" + money(-paisa) : money(paisa), right, y, "right");
    y += strong ? 46 : 38;
  }
  pen.fillStyle = "#58685d";
  font(18);
  put("Made with Enterlogue", EDGE, y + 30);
  return y + 76;
}

// One page that holds one JPEG.
export function pdfOf(jpeg: Uint8Array, pixels: [number, number]): Uint8Array {
  const [width, height] = pixels;
  const page = [420, Math.round((420 * height) / width)]; // points: A5 wide, as tall as the bill
  const text = new TextEncoder();
  const parts: Uint8Array[] = [];
  const starts: number[] = [];
  let size = 0;
  const add = (piece: string | Uint8Array) => {
    const bytes = typeof piece === "string" ? text.encode(piece) : piece;
    parts.push(bytes);
    size += bytes.length;
  };
  const object = (head: string, stream?: Uint8Array) => {
    starts.push(size);
    add(`${starts.length} 0 obj\n${head}\n`);
    if (stream) {
      add("stream\n");
      add(stream);
      add("\nendstream\n");
    }
    add("endobj\n");
  };
  const paint = text.encode(`q ${page[0]} 0 0 ${page[1]} 0 0 cm /Bill Do Q`);
  add("%PDF-1.4\n");
  object("<< /Type /Catalog /Pages 2 0 R >>");
  object("<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  object(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page[0]} ${page[1]}] /Contents 4 0 R ` +
      "/Resources << /XObject << /Bill 5 0 R >> >> >>",
  );
  object(`<< /Length ${paint.length} >>`, paint);
  object(
    `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB ` +
      `/BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`,
    jpeg,
  );
  const table = size;
  add(`xref\n0 ${starts.length + 1}\n0000000000 65535 f \n`);
  for (const start of starts) add(`${String(start).padStart(10, "0")} 00000 n \n`);
  add(`trailer\n<< /Size ${starts.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`);
  const whole = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

export async function billFile(bill: ReceiptRecord): Promise<File> {
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  const pen = canvas.getContext("2d");
  if (!pen) throw new Error("This browser cannot draw the bill.");
  const scale = 2;
  const height = Math.max(draw(pen, bill), 1000);
  canvas.width = WIDTH * scale;
  canvas.height = height * scale;
  pen.scale(scale, scale);
  pen.fillStyle = "#ffffff";
  pen.fillRect(0, 0, WIDTH, height);
  draw(pen, bill);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.9));
  if (!blob) throw new Error("This browser cannot draw the bill.");
  const pdf = pdfOf(new Uint8Array(await blob.arrayBuffer()), [canvas.width, canvas.height]);
  return new File([pdf as BlobPart], `bill-${billNumber(bill.event_id)}.pdf`, { type: "application/pdf" });
}
