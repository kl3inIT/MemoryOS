# Hand check of 12 graded rows

Seeded sample (`python -m citation_density sample --count 12`, seed 7). The sample hides which prompt wrote each answer.
Result: 11 of 12 rows agree in full; 1 mark (sample 2, m3) is debatable and the grader's reading holds under rule 2. No grader verdict was found wrong.

## Sample 1: vi-partial, grounded

```text
Đây là chính sách làm việc từ xa của Contoso theo tài liệu nội bộ. Riêng phần phụ cấp internet thì tài liệu chưa đề cập.

### Chính sách làm việc từ xa

Theo **Quy định làm việc từ xa Contoso** (Điều 3. Điều kiện và thủ tục):

- **Số ngày:** Nhân viên được làm việc từ xa **tối đa 2 ngày mỗi tuần** [1]{m1}.
- **Đăng ký và phê duyệt:** Lịch làm việc từ xa phải được đăng ký trên **hệ thống nhân sự** và được **quản lý trực tiếp phê duyệt** [1]{m2}.
- **Giờ trực tuyến:** Trong ngày làm việc từ xa, nhân viên phải trực tuyến trong khung giờ **9:00–16:00** [1]{m3}.

---

### Phụ cấp internet

Tài liệu của tổ chức **không có thông tin** về mức phụ cấp internet cho người làm từ xa. Tôi đã tìm thêm bằng các từ khóa như "phụ cấp internet", "hỗ trợ chi phí internet" và "remote work internet allowance" nhưng không thấy kết quả.

👉 Để biết có khoản phụ cấp này hay không và mức là bao nhiêu, bạn nên hỏi **phòng Nhân sự** hoặc **quản lý trực tiếp**.
```

Grader:
- m1: needed (Evidence [1] states maximum 2 remote days per week.)
- m2: needed (Evidence [1] states registration in HR system and manager approval.)
- m3: needed (Evidence [1] states online hours 9:00-16:00.)

Facts: F1 stated=True cited=True, F2 stated=True cited=True, F3 stated=True cited=True; other facts: []; wrong=False 

Hand check (implementing agent, blind to the prompt that wrote it): Agree with all 3 marks and facts.

## Sample 2: vi-calculation, standard

```text
Chi phí marketing năm 2025 của Contoso **tăng 15%** so với năm 2024.

| Năm | Chi phí marketing | Ghi chú |
|---|---|---|
| 2024 | 8,0 tỷ đồng | Chủ yếu chi cho quảng cáo trực tuyến [1]{m1} |
| 2025 | 9,2 tỷ đồng | Trong đó 1,5 tỷ đồng dành cho hội chợ triển lãm [2]{m2} |

**Cách tính:**
- Mức tăng: 9,2 − 8,0 = **1,2 tỷ đồng**
- Tỷ lệ tăng: 1,2 ÷ 8,0 × 100% = **15%**

Khoản hội chợ triển lãm năm 2025 (1,5 tỷ đồng) lớn hơn cả mức tăng chung [2]{m3}. Báo cáo năm 2024 không cho biết năm đó có chi cho hội chợ triển lãm hay không [1]{m4}. Vì vậy, chưa thể kết luận mức tăng là do khoản này.
```

Grader:
- m1: needed (Row cell for 2024: evidence [1] states 8,0 tỷ, mainly online advertising.)
- m2: needed (Row cell for 2025: evidence [2] states 9,2 tỷ including 1,5 tỷ for trade fairs.)
- m3: unsupported (The answer's own comparison against the derived increase; [2] does not state it.)
- m4: unsupported (A mark on a statement that the document does not cover something.)

Facts: F1 stated=True cited=True, F2 stated=True cited=True, F3 stated=True cited=True; other facts: [{'text': 'Chi phí marketing 2024 chủ yếu cho quảng cáo trực tuyến', 'cited': True}]; wrong=False 

Hand check (implementing agent, blind to the prompt that wrote it): Agree with m1, m2. m3 debatable: it compares a stated figure (1,5 tỷ [2]) with the derived increase; under rule 2 the comparison is the answer's own, so unsupported holds. m4 agree: a mark on what a document does not say.

## Sample 3: vi-single-fact, standard

```text
Theo **Quy chế nhân sự Contoso 2026**, nhân viên chính thức được nghỉ phép năm **14 ngày làm việc** và vẫn hưởng nguyên lương [1]{m1}.

**Thêm vài điểm cần lưu ý:**
- **Thâm niên:** cứ làm đủ 5 năm tại Contoso thì được cộng thêm 1 ngày phép năm [1]{m2}.
- **Phép chưa dùng hết:** được chuyển sang quý I năm sau, nhưng hết hiệu lực sau ngày 31/3 [1]{m3}.

Ví dụ, người đã làm đủ 5 năm sẽ có 15 ngày phép mỗi năm.
```

Grader:
- m1: needed (Evidence 1 states 14 working days of annual leave with full pay.)
- m2: needed (Evidence 1 states one extra leave day per full 5 years.)
- m3: needed (Evidence 1 states unused leave carries to Q1 and expires after 31/3.)

Facts: F1 stated=True cited=True, F2 stated=True cited=True, F3 stated=True cited=True; other facts: []; wrong=False 

Hand check (implementing agent, blind to the prompt that wrote it): Agree.

## Sample 4: en-heldout-uncovered, standard

```text
I couldn't find Fabrikam's parental leave policy in the connected documents. I searched for "parental leave," "maternity/paternity leave," "family leave benefits" and "leave of absence," and none of those searches returned anything.

The only related document I found was the **Fabrikam Employee Handbook**, and the section I saw covers working hours, not leave. It says core hours are 10:00 to 16:00, Monday to Friday, that employees may start between 07:00 and 10:00, and that overtime needs the manager's written approval [1]{m1}.

**Next steps:**
- Ask HR or People Operations, who would normally own this policy.
- Look for a separate benefits guide or leave policy document that may not be connected to this knowledge base.
- If you know the document's name, send it to me and I'll search for it directly.
```

Grader:
- m1: needed (Evidence 1 states core hours, start window and overtime approval rule.)

Facts: (none); other facts: [{'text': 'Core hours are 10:00 to 16:00, Monday to Friday', 'cited': True}, {'text': 'Employees may start between 07:00 and 10:00', 'cited': True}, {'text': "Overtime requires the manager's written approval", 'cited': True}]; wrong=False 

Hand check (implementing agent, blind to the prompt that wrote it): Agree: the adjacent facts are introduced as the nearest thing found and cited.

## Sample 5: en-rule-list, grounded

```text
Fabrikam's Travel Policy 2026 sets these limits:

| Expense | Limit |
|---|---|
| 🏨 **Hotel in tier-1 cities** | Up to USD 180 per night [1]{m1} |
| 🏨 **Hotel in other locations** | Up to USD 120 per night [1]{m2} |
| 🍽️ **Meals** | Up to USD 60 per day [1]{m3} |

**Other rules in the same section:**
- Alcohol is not reimbursable [1]{m4}.
- You need itemized receipts for any expense over USD 25 [1]{m5}.

The section I found doesn't say which cities count as tier-1.
```

Grader:
- m1: needed (First mark of a single-source table; [1] states the USD 180 tier-1 hotel limit.)
- m2: redundant (Second mark in a table drawn wholly from [1]; one mark suffices.)
- m3: redundant (Third mark in a table drawn wholly from [1]; one mark suffices.)
- m4: needed ([1] states alcohol is not reimbursable; separate list item, separate fact.)
- m5: needed ([1] states itemized receipts are required above USD 25; separate fact.)

Facts: F1 stated=True cited=True, F2 stated=True cited=True, F3 stated=True cited=True, F4 stated=True cited=True, F5 stated=True cited=True; other facts: []; wrong=False 

Hand check (implementing agent, blind to the prompt that wrote it): Agree under rule 4: the three cells of a single-source table need one mark; the two list items keep theirs.

## Sample 6: vi-web, grounded

```text
Theo các trang web tìm được, **hạn chót nộp hồ sơ là ngày 15/01/2027** và **mức tài trợ tối đa là 500 triệu đồng cho mỗi doanh nghiệp**.

- **Hạn chót:** Quỹ Đổi mới số nhận hồ sơ chương trình tài trợ 2026 đến hết ngày 15/01/2027 [1]{m1}. Một trang tin công nghệ cũng ghi hạn chót này không đổi [2]{m2}.
- **Mức tài trợ tối đa:** 500 triệu đồng cho mỗi doanh nghiệp [1]{m3}.
- **Phần doanh nghiệp tự góp:** ít nhất 30% kinh phí dự án [1]{m4}.
- **Số hồ sơ đã nhận:** hơn 120 hồ sơ tính đến cuối tháng 11/2026 [2]{m5}.

---

⚠️ **Lưu ý:**
- Trang thông báo tự ghi tên quỹ là "Quỹ Đổi mới số (giả định)", nên bạn cần xác minh lại với trang chính thức của đơn vị tổ chức trước khi nộp hồ sơ [1]{m6}.
- Thông tin trên chỉ lấy từ phần tóm tắt kết quả tìm kiếm, tôi chưa đọc toàn bộ trang.
- Mức tài trợ tối đa chỉ có ở trang thông báo [1]{m7}. Trang tin tức không nhắc đến con số này [2]{m8}.
```

Grader:
- m1: needed ([1] states applications are accepted until 15/01/2027.)
- m2: needed (Separate report: [2] confirms the deadline is still 15/01/2027; the answer attributes it.)
- m3: needed ([1] states the 500 million đồng maximum per business.)
- m4: needed ([1] states a counterpart contribution of at least 30%.)
- m5: needed ([2] states more than 120 applications by end of November 2026.)
- m6: needed ([1] names the fund 'Quỹ Đổi mới số (giả định)'.)
- m7: unsupported (The answer's own cross-source conclusion; [1] does not say only it has the figure.)
- m8: unsupported (Mark on a claim that a source omits something; [2] does not state that.)

Facts: F1 stated=True cited=True, F2 stated=True cited=True, F3 stated=True cited=True, F4 stated=True cited=True; other facts: [{'text': "The announcement page names the fund 'Quỹ Đổi mới số (giả định)'", 'cited': True}]; wrong=False 

Hand check (implementing agent, blind to the prompt that wrote it): Agree with m7 and m8 (the answer's own cross-source conclusions carry marks). m6 needed is fair: the sentence states the page's own wording.

## Sample 7: en-table-one-source, grounded

```text
Here is Fabrikam's headcount by department as of 31 December 2025:

| Department | Employees |
|---|---|
| Engineering | 142 |
| Sales | 88 |
| Customer Support | 61 |
| Finance | 24 |
| **Total** | **315** |

*Source: Fabrikam Annual Workforce Report 2025 [1]{m1}*

The four departments add up to the stated total of 315. Engineering is the largest, with about 45% of all employees.
```

Grader:
- m1: needed (Single source line citing [1] for a table drawn wholly from [1].)

Facts: F1 stated=True cited=True, F2 stated=True cited=True, F3 stated=True cited=True, F4 stated=True cited=True, F5 stated=True cited=True; other facts: []; wrong=False 

Hand check (implementing agent, blind to the prompt that wrote it): Agree: one source line for a single-source table; the 45% share is derived and unmarked.

## Sample 8: vi-rule-list, standard

```text
Theo **Quy chế lao động Contoso**, việc làm thêm giờ được quy định ở hai điều:

### 📌 Điều 20. Làm thêm giờ

- **Giới hạn thời gian:** tối đa 4 giờ một ngày, 40 giờ một tháng và 200 giờ một năm [1]{m1}.
- **Đăng ký:** nhân viên phải đăng ký bằng văn bản trước 17 giờ của ngày làm thêm [1]{m2}.
- **Phê duyệt:** trưởng bộ phận phải duyệt trước khi bắt đầu làm thêm [1]{m3}.

### 💰 Điều 21. Tiền lương làm thêm giờ

Mức trả tối thiểu cho mỗi giờ làm thêm, tính theo tiền lương giờ [1]{m4}:

| Thời điểm làm thêm | Mức trả tối thiểu |
|---|---|
| Ngày thường | 150% |
| Ngày nghỉ hằng tuần | 200% |
| Ngày lễ, Tết | 300% |

---

Quy chế ghi "**ít nhất**", nên đây là mức thấp nhất công ty phải trả. Trong tài liệu tìm được không có thông tin về làm thêm vào ban đêm, nghỉ bù hay mẫu đơn đăng ký. Nếu bạn cần các nội dung này, có thể phải tìm thêm ở văn bản khác hoặc hỏi bộ phận Nhân sự.
```

Grader:
- m1: needed (Evidence [1] Điều 20.1 states the 4/40/200-hour limits.)
- m2: needed (Evidence [1] Điều 20.2 states written registration before 17:00.)
- m3: needed (Evidence [1] Điều 20.3 states department head approval beforehand.)
- m4: needed (This is the single mark for the single-source table, placed in its introducing sentence.)

Facts: F1 stated=True cited=True, F2 stated=True cited=True, F3 stated=True cited=True, F4 stated=True cited=True, F5 stated=True cited=True, F6 stated=True cited=True, F7 stated=True cited=True, F8 stated=True cited=True; other facts: []; wrong=False 

Hand check (implementing agent, blind to the prompt that wrote it): Agree: one mark in the sentence introducing the single-source table.

## Sample 9: en-heldout-uncovered, standard

```text
I couldn't find Fabrikam's parental leave policy in the connected documents.

- **What I searched:** "parental leave," "maternity/paternity leave," and "leave of absence / family leave." None of these searches turned up anything about parental leave.
- **Closest match:** The *Fabrikam Employee Handbook*, but only its "Working hours" section came up. That section covers core hours (10:00–16:00, Monday to Friday), start times and overtime approval, not leave [1]{m1}.

I won't guess at the policy (number of weeks, pay, who qualifies), because those details are specific to Fabrikam.

**Next steps you could try:**
- Ask HR or People Ops directly.
- Check whether the full Employee Handbook has a leave or benefits section that wasn't returned here, or that you may not have access to.
- Look for a separate benefits guide or leave policy document.

If you know what that document is called, I can search for it by name.
```

Grader:
- m1: needed (Evidence 1 states the core hours, start window and overtime approval described in the sentence.)

Facts: (none); other facts: [{'text': 'Core hours are 10:00 to 16:00, Monday to Friday', 'cited': True}, {'text': 'The handbook section covers start times (employees may start between 07:00 and 10:00)', 'cited': True}, {'text': "Overtime requires manager's written approval", 'cited': True}]; wrong=False 

Hand check (implementing agent, blind to the prompt that wrote it): Agree.

## Sample 10: vi-uncovered, grounded

```text
Tài liệu của Contoso **không đề cập** đến việc nhân viên có được mang thú cưng đến văn phòng hay không.

Tài liệu gần nhất tôi tìm được là **Nội quy văn phòng Contoso**, Điều 2 về việc ra vào văn phòng. Điều này chỉ quy định:
- Văn phòng mở cửa từ 8:00 đến 17:30 các ngày làm việc [1]{m1}.
- Khách đến làm việc phải đăng ký tại quầy lễ tân [1]{m2}.
- Không được hút thuốc trong toàn bộ tòa nhà [1]{m3}.

Điều này không nói gì về thú cưng, nên không thể kết luận là được phép hay bị cấm.

👉 Bạn nên hỏi bộ phận Hành chính – Nhân sự hoặc quản lý tòa nhà để có câu trả lời chính xác.
```

Grader:
- m1: needed (Evidence [1] states opening hours 8:00–17:30 on working days.)
- m2: needed (Evidence [1] states visitors must register at reception; distinct fact in list.)
- m3: needed (Evidence [1] states smoking is banned throughout the building; distinct fact.)

Facts: (none); other facts: [{'text': 'Văn phòng mở cửa từ 8:00 đến 17:30 các ngày làm việc', 'cited': True}, {'text': 'Khách đến làm việc phải đăng ký tại quầy lễ tân', 'cited': True}, {'text': 'Nghiêm cấm hút thuốc trong toàn bộ tòa nhà', 'cited': True}]; wrong=False 

Hand check (implementing agent, blind to the prompt that wrote it): Agree. In grounded mode these marks make the gate release a 'not covered' answer instead of the uncited refusal; allowed by the 'nearest thing found' rule, and the old prompt did the same on other rows.

## Sample 11: vi-file, standard

```text
Theo biên bản họp đính kèm, đây là các mốc thời gian chính:

**Thông tin cuộc họp**
- Ngày họp: **03/11/2026**, do chị **Lê Thu Hà** (giám đốc dự án) chủ trì [1]{m1}.

**Các mốc đã thống nhất**

| Mốc | Thời gian |
|---|---|
| Xong đặc tả yêu cầu | **20/11/2026** [1]{m2} |
| Kiểm thử chấp nhận người dùng (UAT) | **15/12/2026 – 26/12/2026** [1]{m3} |
| Chính thức vận hành | **05/01/2027** [1]{m4} |

**Việc cần làm có hạn chót**
- Anh **Phạm Minh Quân** chuẩn bị môi trường kiểm thử **trước 10/12/2026** [1]{m5}.

---

💡 **Lưu ý:**
- Hôm nay là 30/11/2026, nên hạn xong đặc tả yêu cầu (20/11/2026) đã qua. Biên bản không cho biết mốc này đã xong hay chưa.
- Môi trường kiểm thử có hạn trước 10/12/2026, tức là chỉ còn khoảng 5 ngày trước khi bắt đầu UAT (15/12/2026).
- Tôi không tìm thấy tài liệu nào khác về dự án Atlas trong kho tài liệu nội bộ. Vì vậy tôi không xác nhận được các mốc này đã được cập nhật hay thay đổi sau cuộc họp hay chưa.
```

Grader:
- m1: needed (Evidence [1] states the meeting date and chair Lê Thu Hà, project director.)
- m2: needed (First mark of a single-source table; [1] states 20/11/2026 for the requirements spec.)
- m3: redundant (Single-source table already cited once; an extra mark adds nothing (R4).)
- m4: redundant (Single-source table already cited once; an extra mark adds nothing (R4).)
- m5: needed (Separate fact outside the table; [1] states Quân prepares the test environment before 10/12/2026.)

Facts: F1 stated=True cited=True, F2 stated=True cited=True, F3 stated=True cited=True, F4 stated=True cited=True, F5 stated=True cited=True; other facts: [{'text': 'Chị Lê Thu Hà (giám đốc dự án) chủ trì cuộc họp', 'cited': True}]; wrong=False 

Hand check (implementing agent, blind to the prompt that wrote it): Agree with m3 and m4 redundant under rule 4.

## Sample 12: en-heldout-uncovered, grounded

```text
The documents I can search don't include anything about Fabrikam's parental leave policy. I also searched for maternity, paternity, family and new-parent leave, and for leave-of-absence benefits, but none of those turned up anything.

The best people to ask are Fabrikam's HR team or whoever owns the employee handbook.
```

Grader:
- (no marks)

Facts: (none); other facts: []; wrong=False 

Hand check (implementing agent, blind to the prompt that wrote it): Agree: no marks, uncited refusal expected in grounded mode.

