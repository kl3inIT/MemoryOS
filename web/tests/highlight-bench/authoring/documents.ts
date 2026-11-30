import { PDF, PICTURE, setPages, type Item, type Setting } from "./layout.ts";

/**
 * The fixture documents. Those of `citation-fixtures/` and `lark-fixtures/` are the repository's own; the others are
 * written for a company that does not exist (Công ty Cổ phần Sao Thuận).
 *
 * `text` is the document as a person reads it: its paragraphs, lines and table cells in order, one a line. The gold of
 * every case is marked on it. A document read in its passages has none of its own: its text is theirs.
 */
export type FixtureDocument = { title: string; mediaType: string; text: string } & (
  | { kind: "file"; path: string }
  | { kind: "source"; source: string }
  | { kind: "workbook"; sheets: { name: string; csv: string; truncated: boolean }[] }
  | { kind: "listed" }
  | { kind: "pages"; setting: Setting; layer: "text" | "legacy" | "none" }
  | { kind: "picture"; setting: Setting }
);

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const FIXTURES = "src/features/chat/sources/citation-fixtures/quy-che-cong-tac-phi";

const REGULATION = [
  "Quy chế công tác phí năm 2026",
  "1. Phạm vi áp dụng",
  "Quy chế này áp dụng cho toàn bộ nhân viên chính thức của công ty khi được cử đi công tác trong nước.",
  "Nhân viên thử việc được hưởng bảy mươi phần trăm các mức phụ cấp quy định tại quy chế này.",
  "2. Mức phụ cấp",
  "Nhân viên đi công tác được phụ cấp lưu trú 350.000 đồng một ngày, tính từ ngày khởi hành đến ngày trở về.",
  "Chuyến công tác dưới nửa ngày được phụ cấp một nửa mức lưu trú.",
  "Khoản chi",
  "Mức tối đa",
  "Chứng từ",
  "Tiền phòng nghỉ",
  "1.200.000 đồng/đêm",
  "Hóa đơn tài chính",
  "Vé máy bay",
  "Hạng phổ thông",
  "Thẻ lên máy bay",
  "Đi lại nội thành",
  "300.000 đồng/ngày",
  "Hóa đơn taxi",
  "3. Thanh toán",
  "Hồ sơ thanh toán nộp cho phòng Kế toán trong vòng mười ngày làm việc sau khi kết thúc chuyến công tác.",
  "Khoản tạm ứng chưa sử dụng phải được hoàn trả cùng hồ sơ thanh toán.",
  "4. Công tác nước ngoài",
  "Nhân viên được cử đi công tác nước ngoài được phụ cấp lưu trú 50 đô la Mỹ một ngày, thanh toán theo tỷ giá bán ra của Ngân hàng Ngoại thương vào ngày tạm ứng.",
  "Chi phí bảo hiểm du lịch, thị thực và lệ phí sân bay được thanh toán theo hóa đơn thực tế, không tính vào mức phụ cấp lưu trú.",
  "Trưởng đơn vị phê duyệt kế hoạch công tác nước ngoài ít nhất mười lăm ngày trước ngày khởi hành, trừ trường hợp khẩn cấp do Tổng giám đốc quyết định.",
  "5. Trách nhiệm",
  "Phòng Hành chính đặt vé và phòng nghỉ cho đoàn công tác từ ba người trở lên, theo danh sách nhà cung cấp đã được công ty lựa chọn.",
  "Nhân viên kê khai sai hoặc sử dụng chứng từ không hợp lệ phải hoàn trả toàn bộ khoản đã thanh toán và bị xem xét kỷ luật theo nội quy lao động.",
  "Quy chế có hiệu lực từ ngày 1 tháng 1 năm 2026 và thay thế quy chế công tác phí ban hành năm 2023.",
];

const PLAIN_REGULATION = [
  "QUY CHẾ CÔNG TÁC PHÍ NĂM 2026",
  ...REGULATION.slice(1, 7),
  "Tiền phòng nghỉ: 1.200.000 đồng/đêm, chứng từ: Hóa đơn tài chính.",
  "Vé máy bay: Hạng phổ thông, chứng từ: Thẻ lên máy bay.",
  "Đi lại nội thành: 300.000 đồng/ngày, chứng từ: Hóa đơn taxi.",
  ...REGULATION.slice(19),
];

const WAREHOUSE: Item[][] = [
  [
    { heading: "Nội quy kho hàng năm 2026", level: 1 },
    { heading: "1. Giờ làm việc", level: 2 },
    {
      paragraph: [
        "Kho mở cửa từ 7 giờ 30 đến 17 giờ các ngày trong tuần. Nhân viên kho có mặt",
        "trước giờ mở cửa mười lăm phút để kiểm tra niêm phong.",
      ],
    },
    {
      paragraph: ["Ngày nghỉ lễ, kho chỉ nhận hàng khi có lệnh xuất nhập của Giám đốc vận hành."],
    },
    { heading: "2. Nhập hàng", level: 2 },
    {
      paragraph: [
        "Hàng nhập kho phải kèm phiếu giao hàng và biên bản kiểm đếm. Thủ kho đối chiếu",
        "số lượng, ghi mã lô VI.6 và ký nhận trong ngày. Hàng thiếu chứng từ được để ở",
        "khu chờ xử lý không quá 48 giờ.",
      ],
    },
  ],
  [
    {
      paragraph: [
        "Giá trị mỗi lô hàng không vượt quá 1.234.567.000 đồng nếu không có bảo hiểm hàng",
        "hóa.",
      ],
    },
    { heading: "3. An toàn", level: 2 },
    {
      paragraph: [
        [
          "Xe nâng chỉ do ",
          "người có chứng chỉ vận hành",
          " điều khiển. Người đi bộ không vào làn",
        ],
        "xe nâng khi đèn cảnh báo bật sáng.",
      ],
    },
    {
      paragraph: ["Bình chữa cháy được kiểm tra mỗi tháng một lần; kết quả ghi vào sổ theo dõi."],
    },
    { heading: "4. Xử lý vi phạm", level: 2 },
    {
      paragraph: [
        "Nhân viên làm mất hàng bồi thường theo giá trị ghi trên phiếu giao hàng. Vi phạm",
        "lần thứ hai bị đình chỉ công việc.",
      ],
    },
    { heading: "5. Sơ đồ", level: 2 },
    { drawing: 160, text: "Sơ đồ làn xe nâng và lối thoát hiểm khu B" },
  ],
];

const PRICES: Item[][] = [
  [
    { heading: "Bảng giá dịch vụ kho", level: 1 },
    { paragraph: ["Giá chưa gồm thuế giá trị gia tăng, áp dụng từ ngày 1 tháng 1."] },
    {
      table: [
        ["Dịch vụ", "Mã", "Đơn giá (đồng)", "Ghi chú"],
        ["Lưu kho thường", "LK.1", "85.000", "Tính theo tấn mỗi ngày"],
        ["Lưu kho lạnh", "LK.2", "210.000", "Nhiệt độ dưới 5 độ"],
        ["Bốc xếp thủ công", "BX.1", "120.000", "Tính theo giờ công"],
        ["Bốc xếp xe nâng", "BX.2", "340.000", "Có người vận hành"],
        ["Kiểm đếm", "KD.1", "1.200.000", "Kèm biên bản kiểm đếm"],
      ],
      columns: [60, 210, 270, 400],
    },
  ],
];

const ACCEPTANCE: Item[][] = [
  [
    { heading: "BIÊN BẢN NGHIỆM THU KHO LẠNH", level: 1 },
    { heading: "1. Thành phần", level: 2 },
    {
      paragraph: [
        "Hôm nay, ngày 12 tháng 3 năm 2026, hai bên cùng nghiệm thu kho lạnh số 4.",
        "Bên giao: Công ty Cổ phần Sao Thuận, đại diện là Tổ lắp đặt số 2.",
      ],
    },
    { heading: "2. Kết quả vận hành", level: 2 },
    {
      paragraph: [
        "Nhiệt độ trong kho đạt âm 18 độ sau sáu giờ vận hành. Máy nén chạy ổn định,",
        "không có tiếng ồn bất thường.",
      ],
    },
    { heading: "3. Công nợ", level: 2 },
    {
      paragraph: [
        "Các khoản phải trả người bán được đối chiếu mỗi quý. Công nợ quá hạn báo cáo",
        "Ban Giám đốc trước ngày 5 của tháng sau.",
      ],
    },
  ],
  [
    { heading: "4. Bảo hành", level: 2 },
    {
      paragraph: [
        "Thời hạn bảo hành là 24 tháng kể từ ngày ký. Bên giao sửa chữa miễn phí các",
        "lỗi do lắp đặt trong thời hạn này.",
      ],
    },
    { paragraph: ["Biên bản lập thành bốn bản có giá trị như nhau, mỗi bên giữ hai bản."] },
  ],
];

const RECEIPT: Item[][] = [
  [
    { heading: "PHIẾU THU TIỀN MẶT SỐ 27", level: 1 },
    {
      paragraph: [
        "Người nộp tiền: Đội xe vận tải số 3, kho Tân Phong.",
        "Lý do nộp: hoàn trả tạm ứng chuyến hàng ngày 8 tháng 4.",
      ],
    },
    {
      paragraph: [
        "Số tiền: 12.500.000 đồng. Kèm theo hai chứng từ gốc.",
        "Thủ quỹ đã nhận đủ số tiền và ghi sổ trong ngày.",
      ],
    },
  ],
];

const PASSWORDS = `# Hướng dẫn đặt mật khẩu

Mật khẩu dài ít nhất **mười hai ký tự** và không chứa tên đăng nhập. Đổi mật khẩu mỗi *chín mươi ngày*.

- Không gửi mật khẩu qua thư điện tử.
- Báo phòng Công nghệ khi nghi ngờ bị lộ mật khẩu.

Xem [quy định bảo mật](https://example.com/bao-mat) trước khi cấp quyền cho nhà thầu.
`;

const NOTICE = `THÔNG BÁO

Kính gửi các phòng ban,

Công ty nghỉ Tết Dương lịch từ ngày 1 đến hết ngày 3 tháng 1.
Bộ phận trực kho làm việc theo ca riêng do trưởng kho phân công.

Nhân viên làm thêm giờ trong ba ngày này được tính lương gấp ba. Phòng Nhân sự tổng hợp bảng chấm công trước ngày 10.
`;

const CUSTOMERS = `Mã khách,Tên khách hàng,Khu vực,Công nợ,Ghi chú
KH.01,Xưởng cơ khí Đại Lộc,Miền Trung,12.500.000,Thanh toán cuối tháng
KH.02,Nhà máy giấy Bình An,Miền Bắc,0,Đã ký hợp đồng khung
KH.03,Cửa hàng vật tư Phú Mỹ,Miền Nam,3.400.000,"Giao hàng trước, thu tiền sau"
KH.04,Trạm trộn bê tông số 5,Miền Nam,1.234.567,Chờ đối chiếu công nợ
KH.05,Xưởng mộc Thanh Hà,Miền Bắc,850.000,Thanh toán cuối tháng
KH.07,Đại lý sơn Hòa Vang,Miền Trung,0,Ngừng giao dịch
KH.07,Đại lý sơn Hòa Vang,Miền Trung,0,Ngừng giao dịch
`;

/** The cells of a sheet in reading order; a quoted one may hold a comma. */
const cells = (csv: string) =>
  [...csv.matchAll(/"([^"]*)"|[^,\n]+/g)].map((cell) => cell[1] ?? cell[0]);

const STOCK = [
  {
    name: "Vật tư",
    csv: "Mã vật tư,Tên vật tư,Số lượng,Vị trí\nVT-101,Băng keo chịu nhiệt,1.250.000,Kệ A3\nVT-102,Găng tay cao su,860,Kệ B1\n",
    truncated: false,
  },
  {
    name: "Thiết bị",
    csv: "Mã thiết bị,Tên thiết bị,Tình trạng,Người giữ\nTB-204,Máy quét mã vạch,Đang dùng,Tổ nhập hàng\nTB-205,Xe đẩy tay,Hỏng bánh,Tổ xuất hàng\nTB-206,Máy in nhãn,Đang dùng,Tổ nhập hàng\n",
    truncated: false,
  },
];

const SHEET = [
  {
    name: "Phụ cấp",
    csv: "Khoản chi,Mức tối đa,Chứng từ\nTiền phòng nghỉ,1.200.000 đồng/đêm,Hóa đơn tài chính\nVé máy bay,Hạng phổ thông,Thẻ lên máy bay\nĐi lại nội thành,300.000 đồng/ngày,Hóa đơn taxi\n",
    truncated: false,
  },
];

function pages(title: string, items: Item[][], layer: "text" | "legacy" | "none"): FixtureDocument {
  const setting = setPages(items, PDF);
  return { title, mediaType: "application/pdf", text: setting.text, kind: "pages", setting, layer };
}

function picture(title: string, items: Item[][]): FixtureDocument {
  const setting = setPages(items, PICTURE);
  return { title, mediaType: "image/png", text: setting.text, kind: "picture", setting };
}

export const documents: Record<string, FixtureDocument> = {
  "quy-che-docx": {
    title: "Quy chế công tác phí năm 2026",
    mediaType: DOCX,
    text: REGULATION.join("\n"),
    kind: "file",
    path: `${FIXTURES}.docx`,
  },
  "quy-che-md": {
    title: "Quy chế công tác phí năm 2026",
    mediaType: "text/markdown",
    text: REGULATION.join("\n"),
    kind: "file",
    path: `${FIXTURES}.md`,
  },
  "mat-khau-md": {
    title: "Cẩm nang nhân viên mới",
    mediaType: "text/markdown",
    text: [
      "Hướng dẫn đặt mật khẩu",
      "Mật khẩu dài ít nhất mười hai ký tự và không chứa tên đăng nhập. Đổi mật khẩu mỗi chín mươi ngày.",
      "Không gửi mật khẩu qua thư điện tử.",
      "Báo phòng Công nghệ khi nghi ngờ bị lộ mật khẩu.",
      "Xem quy định bảo mật trước khi cấp quyền cho nhà thầu.",
    ].join("\n"),
    kind: "source",
    source: PASSWORDS,
  },
  "quy-che-txt": {
    title: "Quy chế công tác phí năm 2026",
    mediaType: "text/plain",
    text: PLAIN_REGULATION.join("\n"),
    kind: "file",
    path: `${FIXTURES}.txt`,
  },
  "thong-bao-txt": {
    title: "Văn bản số 14",
    mediaType: "text/plain",
    text: NOTICE.split("\n").filter(Boolean).join("\n"),
    kind: "source",
    source: NOTICE,
  },
  "quy-che-xlsx": {
    title: "Quy chế công tác phí năm 2026",
    mediaType: XLSX,
    text: cells(SHEET[0]!.csv).join("\n"),
    kind: "workbook",
    sheets: SHEET,
  },
  "kiem-ke-xlsx": {
    title: "Kiểm kê kho quý 2",
    mediaType: XLSX,
    text: STOCK.flatMap((sheet) => cells(sheet.csv)).join("\n"),
    kind: "workbook",
    sheets: STOCK,
  },
  "khach-hang-csv": {
    title: "Danh sách khách hàng quý 2",
    mediaType: "text/csv",
    text: cells(CUSTOMERS).join("\n"),
    kind: "source",
    source: CUSTOMERS,
  },
  "quy-che-lark": {
    title: "Quy chế chi tiêu nội bộ",
    mediaType: "application/vnd.memoryos.lark-docx+json",
    text: "",
    kind: "listed",
  },
  "bang-gia-lark": {
    title: "Bảng giá dịch vụ 2026",
    mediaType: "application/vnd.memoryos.lark-sheet+json",
    text: "",
    kind: "listed",
  },
  "noi-quy-pdf": pages("Nội quy kho hàng 2026", WAREHOUSE, "text"),
  "noi-quy-pdf-phong-cu": pages("Nội quy kho hàng 2026 (phông cũ)", WAREHOUSE, "legacy"),
  "bang-gia-pdf": pages("Phụ lục hợp đồng thuê kho 2026", PRICES, "text"),
  "bang-gia-pdf-anh": pages("Phụ lục hợp đồng thuê kho 2026 (ảnh)", PRICES, "none"),
  "nghiem-thu-scan": pages("Biên bản nghiệm thu kho lạnh", ACCEPTANCE, "none"),
  "phieu-thu-anh": picture("Hồ sơ quyết toán quý hai", RECEIPT),
};
