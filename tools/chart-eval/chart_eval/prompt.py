# One prompt for every model. The "not readable" rule is the point of the evaluation: a wrong number in a search
# index is worse than no text (docs/increments/completed/mem-192-ocr-gpu/design.md, "Nhận dạng biểu đồ tắt").
PROMPT = """You are reading one cropped block of a document page. It may be a chart or some other figure.

Answer in plain text with these parts:
1. Kind: line chart, bar chart, pie chart, table, or "not a chart" (a photo, a diagram, an illustration).
2. Title: the title printed on the block, or "not readable".
3. Series: the name of each series as printed in the legend or labels.
4. Values: for each series, each value you can read, written with its label (for example the year) and its unit.
   Copy numbers exactly as printed, including the decimal mark.

Rules:
- Use only what is printed on the block. Do not estimate a value from the height of a bar, the position of a point or
  the size of a slice.
- For a value you cannot read, write "not readable". Never put a number in its place.
- If the block is not a chart, say so, describe it in one sentence and list no values.
"""
