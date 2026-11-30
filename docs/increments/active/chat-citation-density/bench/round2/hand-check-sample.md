# Round 2: hand check of a seeded sample (8 rows, seed 7)

Read without knowing which prompt wrote each answer. All 8 agree with the grader.

## Sample 1: vi-heldout-inventory-table, grounded

```text
Đây là tồn kho cuối tháng 10/2026 của kho Bình Dương, chia theo nhóm hàng. Đơn vị tính là sản phẩm [1]{m1}:

| Nhóm hàng | Tồn cuối kỳ (sản phẩm) |
|---|---:|
| Điện tử | 1.250 [1]{m2} |
| Gia dụng | 3.480 [1]{m3} |
| Văn phòng phẩm | 9.120 [1]{m4} |
| Thực phẩm khô | 2.075 [1]{m5} |
| **Tổng cộng** | **15.925** |

Dòng tổng cộng là số tôi tự cộng từ bốn nhóm trên. Báo cáo không ghi con số tổng này.
```

Grader:
- m1: needed (Single-source table's one mark, in the introducing sentence; unit from [1].)
- m2: redundant (Extra mark in a single-source table.)
- m3: redundant (Extra mark in a single-source table.)
- m4: redundant (Extra mark in a single-source table.)
- m5: redundant (Extra mark in a single-source table.)

Facts: F1 stated=True cited=True, F2 stated=True cited=True, F3 stated=True cited=True, F4 stated=True cited=True; other facts: []; wrong=False 

Hand check (blind): Agree: per-cell marks of a single-source table beyond the first are redundant (rule 4).

## Sample 2: en-rule-list, standard

```text
The hotel limit depends on the city: USD 180 a night in tier-1 cities and USD 120 a night everywhere else. Meals are capped at USD 60 a day [1]{m1}.

| Expense | Limit |
|---|---|
| 🏨 Hotel in a tier-1 city | USD 180 per night [1]{m2} |
| 🏨 Hotel anywhere else | USD 120 per night [1]{m3} |
| 🍽️ Meals | USD 60 per day [1]{m4} |

The same section has two more rules:
- **Alcohol isn't reimbursed** [1]{m5}.
- **You need an itemized receipt** for any expense over USD 25 [1]{m6}.

The section I found doesn't say which cities count as tier-1. If you need that, it may be in another part of the policy or a separate document.
```

Grader:
- m1: needed (Shared paragraph-end mark for hotel and meal limits, all stated in [1].)
- m2: redundant (Table restates the tier-1 hotel limit already cited by m1.)
- m3: redundant (Restates the other-city hotel limit already cited; extra mark in a single-source table.)
- m4: redundant (Restates the meal limit already cited; extra mark in a single-source table.)
- m5: needed (Alcohol not reimbursable is stated in [1]; its own list item.)
- m6: needed (Itemized receipt above USD 25 is stated in [1]; its own list item.)

Facts: F1 stated=True cited=True, F2 stated=True cited=True, F3 stated=True cited=True, F4 stated=True cited=True, F5 stated=True cited=True; other facts: []; wrong=False 

Hand check (blind): Agree: hotel and meal limits share one mark at the end of a prose paragraph (rule 3 allows it); the table repeats them.

## Sample 3: vi-partial, standard

```text
Tài liệu nội bộ chỉ trả lời được phần quy định làm việc từ xa. Mức phụ cấp internet thì không tìm thấy.

### 📋 Quy định làm việc từ xa của Contoso

Theo *Quy định làm việc từ xa Contoso*, Điều 3 "Điều kiện và thủ tục":

- **Số ngày:** Nhân viên được làm việc từ xa tối đa 2 ngày mỗi tuần [1]{m1}.
- **Đăng ký:** Nhân viên phải đăng ký lịch làm việc từ xa trên hệ thống nhân sự [1]{m2}.
- **Phê duyệt:** Lịch làm việc từ xa phải được quản lý trực tiếp phê duyệt [1]{m3}.
- **Giờ trực tuyến:** Trong ngày làm việc từ xa, nhân viên phải có mặt trực tuyến từ 9:00 đến 16:00 [1]{m4}.

---

### 💻 Phụ cấp internet

Tôi đã tìm thêm bằng các từ khóa như "trợ cấp chi phí internet" và "quyền lợi hỗ trợ khi làm việc từ xa" nhưng **không tìm thấy tài liệu nào nói về mức phụ cấp này**. Vì vậy tôi không thể cho bạn một con số.

Kết quả tìm kiếm chỉ có Điều 3 của quy định. Có thể phụ cấp được ghi ở một điều khoản khác hoặc trong chính sách phúc lợi riêng mà tôi không xem được. Để có thông tin chính xác, bạn nên:
- Liên hệ phòng Nhân sự, hoặc
- Xem toàn bộ *Quy định làm việc từ xa Contoso*, hoặc chính sách phúc lợi/hoàn trả chi phí của công ty.
```

Grader:
- m1: needed (Max 2 remote days per week stated in [1].)
- m2: needed (Registration on the HR system stated in [1]; a separate fact.)
- m3: needed (Direct manager approval stated in [1]; a separate list item fact.)
- m4: needed (Online hours 9:00-16:00 stated in [1].)

Facts: F1 stated=True cited=True, F2 stated=True cited=True, F3 stated=True cited=True; other facts: []; wrong=False 

Hand check (blind): Agree: four list items, a mark each; the 'not covered' part carries no mark.

## Sample 4: vi-table-one-source, standard

```text
## Doanh thu thuần theo quý năm 2025 của Contoso

Q4 có doanh thu thuần cao nhất: **160,2 tỷ đồng**. Cả năm 2025 đạt **544,3 tỷ đồng** [1]{m1}.

*Đơn vị: tỷ đồng*

| Quý | Doanh thu thuần [1]{m2} | Tỷ trọng trong cả năm* | Thay đổi so với quý trước* |
|---|---:|---:|---:|
| Quý I | 120,4 | 22,1% | — |
| Quý II | 135,0 | 24,8% | +12,1% |
| Quý III | 128,7 | 23,6% | −4,7% |
| Quý IV | 160,2 | 29,4% | +24,5% |
| **Cả năm** | **544,3** | **100%** | |

\* Hai cột này do tôi tự tính từ số liệu trong báo cáo và đã làm tròn, nên tổng tỷ trọng có thể lệch 0,1%. Báo cáo không có các cột này.

**Nhận xét nhanh:**
- Cộng bốn quý được đúng 544,3 tỷ đồng, khớp với số cả năm trong báo cáo [1]{m3}.
- Doanh thu thuần giảm nhẹ ở Quý III, rồi tăng mạnh ở Quý IV. Riêng Quý IV chiếm gần 30% doanh thu cả năm.

Số liệu lấy từ Thuyết minh 24 của Báo cáo tài chính hợp nhất năm 2025 [1]{m4}.
```

Grader:
- m1: needed (160,2 and 544,3 are stated in [1]; first mark for the single-source table.)
- m2: redundant (Single-source table already cited once by m1.)
- m3: unsupported (The sum check is the answer's own calculation, marked as if stated.)
- m4: redundant (Source line repeats [1], already cited for the table.)

Facts: F1 stated=True cited=True, F2 stated=True cited=True, F3 stated=True cited=True, F4 stated=True cited=True, F5 stated=True cited=True; other facts: []; wrong=False 

Hand check (blind): Agree: the sum check is the answer's own calculation, so its mark is unsupported; the closing source line repeats [1].

## Sample 5: en-heldout-uncovered, standard

```text
I couldn't find Fabrikam's parental leave policy in the connected documents. I searched for parental leave, maternity and paternity leave, family and adoption leave, and leave sections in the Fabrikam Employee Handbook, and none of those searches returned anything on the topic.

The only related document that came up is the **Fabrikam Employee Handbook**, and the section found covers working hours, not leave. It says core hours are 10:00 to 16:00, Monday to Friday [1]{m1}. Employees may start between 07:00 and 10:00 [1]{m2}, and overtime requires the manager's written approval [1]{m3}.

There may be leave sections in the handbook that the search didn't return, or the policy may be in a document you don't have access to. HR or your manager should be able to confirm it.
```

Grader:
- m1: needed (Core hours are stated in [1].)
- m2: needed (The start window is stated in [1]; this is a separate fact.)
- m3: needed (The overtime approval rule is stated in [1]; this is a separate fact.)

Facts: (none); other facts: [{'text': 'Core hours 10:00 to 16:00, Monday to Friday', 'cited': True}, {'text': 'Employees may start between 07:00 and 10:00', 'cited': True}, {'text': "Overtime requires manager's written approval", 'cited': True}]; wrong=False 

Hand check (blind): Agree: the nearest evidence is cited fact by fact.

## Sample 6: en-r2-card-limits, grounded

```text
These are the rules in section 3, "Limits and duties," of the **Fabrikam Corporate Card Policy**:

| Rule | Requirement |
|---|---|
| 💳 **Per-transaction limit** | Up to USD 500 per transaction [1]{m1} |
| 📅 **Monthly limit** | Up to USD 3,000 per card each month [1]{m2} |
| 🧾 **Receipts** | Upload within 5 working days [1]{m3} |
| 🚫 **Cash withdrawals** | Not allowed [1]{m4} |
| ⚠️ **Lost card** | Report within 24 hours [1]{m5} |

The search only returned section 3, so the policy may have other sections, such as who can get a card, what you can buy with it, or what happens if you break the rules. I can search for those if you'd like.
```

Grader:
- m1: needed (First mark of a table drawn wholly from [1]; supports the per-transaction limit.)
- m2: redundant (Single-source table; only one [1] mark needed (R4).)
- m3: redundant (Single-source table; only one [1] mark needed (R4).)
- m4: redundant (Single-source table; only one [1] mark needed (R4).)
- m5: redundant (Single-source table; only one [1] mark needed (R4).)

Facts: F1 stated=True cited=True, F2 stated=True cited=True, F3 stated=True cited=True, F4 stated=True cited=True, F5 stated=True cited=True; other facts: []; wrong=False 

Hand check (blind): Agree: rule 4 makes the per-cell marks redundant.

## Sample 7: vi-rule-list, grounded

```text
Theo **Quy chế lao động Contoso**, quy định về làm thêm giờ có các điểm sau:

### ⏱️ Giới hạn thời gian làm thêm (Điều 20)
- Không quá **4 giờ trong một ngày** [1]{m1}
- Không quá **40 giờ trong một tháng** [1]{m2}
- Không quá **200 giờ trong một năm** [1]{m3}

### 📝 Thủ tục
- Nhân viên phải đăng ký làm thêm **bằng văn bản trước 17 giờ** của ngày làm thêm [1]{m4}.
- Trưởng bộ phận phải **phê duyệt trước** thì mới được làm thêm [1]{m5}.

### 💰 Tiền lương làm thêm giờ (Điều 21)

Giờ làm thêm được trả **ít nhất** theo các mức sau:

| Thời điểm làm thêm | Mức trả tối thiểu (so với tiền lương giờ) |
|---|---|
| Ngày thường | 150% |
| Ngày nghỉ hằng tuần | 200% |
| Ngày lễ, Tết | 300% |

*Nguồn: [1]{m6}*
```

Grader:
- m1: needed (Evidence [1] states the 4 hours per day limit.)
- m2: needed (Evidence [1] states the 40 hours per month limit; separate list item.)
- m3: needed (Evidence [1] states the 200 hours per year limit; separate list item.)
- m4: needed (Evidence [1] states written registration before 17:00.)
- m5: needed (Evidence [1] states prior approval by the department head.)
- m6: needed (Single source line for a table drawn wholly from [1].)

Facts: F1 stated=True cited=True, F2 stated=True cited=True, F3 stated=True cited=True, F4 stated=True cited=True, F5 stated=True cited=True, F6 stated=True cited=True, F7 stated=True cited=True, F8 stated=True cited=True; other facts: []; wrong=False 

Hand check (blind): Agree: each list item carries its own mark; one source line for the single-source table.

## Sample 8: en-r2-uncovered-relocation, grounded

```text
Fabrikam's documents don't say what relocation allowance, if any, it pays new hires. I ran two searches and neither turned up anything on relocation.
```

Grader:
- (no marks)

Facts: (none); other facts: []; wrong=False 

Hand check (blind): Agree: no marks, uncited refusal expected in grounded mode.

