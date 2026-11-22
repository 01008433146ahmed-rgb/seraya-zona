---
name: gov-zakupki-docling
description: >-
  2026 production standard for deep parsing of Russian EIS public procurement
  (zakupki.gov.ru, 44-FZ / 223-FZ) and heavy ministerial PDF/DOCX/XML documents
  (including Minsport RF tenders, specifications, protocols, and merged-cell estimates)
  using Mintsifry RF Trusted CA certificates, Scrapling, lxml, pdfplumber/pypdfium2,
  and optional DS4SD/docling into structured JSON, Markdown, and XLSX.
---

# Gov Zakupki & Heavy Document Parsing (`gov-zakupki-docling`)

Activate this skill whenever parsing **zakupki.gov.ru** (44-ФЗ / 223-ФЗ), extracting full cards of notices/contracts/commission protocols, or converting complex multi-page Russian PDF/DOCX estimates and technical specifications (ТЗ) into structured JSON, Markdown, or Excel.

## 1. TLS & Anti-Block Contract (Russian Gov Portals)
- Always route HTTPS requests to `zakupki.gov.ru` and `*.gov.ru` through the bundled **НУЦ Минцифры РФ** CA store (`C:\Project\radar\toolkits\eis_docling\certs\russian_trusted_bundle.pem`, combining `certifi` + `russian_trusted_root_ca` + `russian_trusted_sub_ca`) to prevent `SSL: CERTIFICATE_VERIFY_FAILED`.
- Prefer official XML print forms first (`viewXml.html?regNumber=...` / `contractReestrNumber=...`) before scraping HTML; use `Scrapling` (`Selector` / resilient fetcher) for HTML print forms.

## 2. Mandatory Extraction Fields (Zero Omissions)
- **Card metadata**: `reg_number`, law (`44-ФЗ` / `223-ФЗ`), `doc_type`, `object_info`, `publish_date`, `price`, `currency`.
- **Entities**: Customer & Supplier full/short names, `INN`, `KPP`, `OGRN`, `IKZ`, legal/fact addresses, all phones & emails.
- **People (full FIO)**: Executives, signatories, responsible contact officers, AND every commission member (`lastName + firstName + middleName`, role, title, phone, email).
- **Commercial structure**: Execution stages (`start_date`, `end_date`, `amount`) and full OKPD2 / KTRU specification items.
- **Attached PDF/DOCX tables**: Reconstruct vertically merged (`SPAN` / `vMerge`) and horizontally merged (`gridSpan`) cells and stitch multi-page continuation tables with matching column schemas (supports `pdfplumber`+`pypdfium2`+`python-docx` and `DS4SD/docling`).

## 3. Ready-to-Use Combat CLI (`C:\Project\radar\toolkits\eis_docling\`)

Parse local XML/HTML/PDF/DOCX/ZIP archive (generates `.json`, `.md`, `.xlsx`):
```powershell
C:\Project\radar\toolkits\eis_docling\.venv\Scripts\python.exe `
  C:\Project\radar\toolkits\eis_docling\parse_eis_and_docs.py `
  "C:\path\to\package.zip" --out-dir "C:\Project\radar\toolkits\eis_docling\out" --stem "lot_report"
```

Fetch & parse live by 19-digit EIS notice or contract number:
```powershell
C:\Project\radar\toolkits\eis_docling\.venv\Scripts\python.exe `
  C:\Project\radar\toolkits\eis_docling\parse_eis_and_docs.py `
  --reg-number 0173100004526000189 --stem "eis_0173100004526000189"
```

## 4. Automated Verification Gate
Run the bundled self-test (checks Mintsifry CA SSL, 44-ФЗ XML 5 FIOs, 2-page merged PDF, DOCX, and 4-sheet XLSX):
```powershell
python .agents/skills/gov-zakupki-docling/scripts/verify_eis_toolkit.py
```
