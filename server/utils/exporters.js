import ExcelJS from 'exceljs'
import PDFDocument from 'pdfkit'

function escapeCsvCell(val) {
  const str = val === null || val === undefined ? '' : String(val)
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

export function buildCsvBuffer({ columns, rows }) {
  const header = columns.map((c) => escapeCsvCell(c.header)).join(',')
  const body = rows.map((row) => columns.map((c) => escapeCsvCell(row[c.key])).join(','))
  const csv = [header, ...body].join('\r\n')
  return Buffer.from('\uFEFF' + csv, 'utf8')
}

export async function buildXlsxBuffer({ title, columns, rows }) {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'TEJASKP AI SOFTWARE Company Inbox & CRM Portal'
  workbook.created = new Date()

  const sheet = workbook.addWorksheet(title.slice(0, 31) || 'Report')
  sheet.columns = columns.map((c) => ({
    header: c.header,
    key: c.key,
    width: c.width || 22,
  }))

  const headerRow = sheet.getRow(1)
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF17243B' },
  }

  for (const row of rows) {
    sheet.addRow(row)
  }

  sheet.views = [{ state: 'frozen', ySplit: 1 }]
  const arrayBuffer = await workbook.xlsx.writeBuffer()
  return Buffer.from(arrayBuffer)
}

export async function buildPdfBuffer({ title, subtitle, columns, rows }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 36, size: 'LETTER', layout: columns.length > 5 ? 'landscape' : 'portrait' })
    const chunks = []
    doc.on('data', (chunk) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right

    doc.fillColor('#17243B').fontSize(16).font('Helvetica-Bold').text(title)
    if (subtitle) {
      doc.moveDown(0.25)
      doc.fillColor('#5B687D').fontSize(9).font('Helvetica').text(subtitle)
    }
    doc.moveDown(0.25)
    doc.fillColor('#8791A1').fontSize(8).text(`Generated: ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC · Records: ${rows.length}`)
    doc.moveDown(0.8)

    const colWidth = pageWidth / Math.max(columns.length, 1)

    const drawHeader = () => {
      const y = doc.y
      doc.save()
      doc.rect(doc.page.margins.left, y, pageWidth, 20).fill('#17243B')
      doc.fillColor('#FFFFFF').fontSize(8).font('Helvetica-Bold')
      columns.forEach((col, i) => {
        doc.text(col.header, doc.page.margins.left + i * colWidth + 4, y + 6, {
          width: colWidth - 8,
          ellipsis: true,
          lineBreak: false,
        })
      })
      doc.restore()
      doc.y = y + 24
    }

    drawHeader()

    rows.forEach((row, idx) => {
      if (doc.y > doc.page.height - doc.page.margins.bottom - 28) {
        doc.addPage()
        drawHeader()
      }
      const y = doc.y
      if (idx % 2 === 1) {
        doc.save()
        doc.rect(doc.page.margins.left, y - 2, pageWidth, 18).fill('#F6F8FB')
        doc.restore()
      }
      doc.fillColor('#202B3D').fontSize(8).font('Helvetica')
      columns.forEach((col, i) => {
        const value = row[col.key] === null || row[col.key] === undefined ? '—' : String(row[col.key])
        doc.text(value, doc.page.margins.left + i * colWidth + 4, y + 2, {
          width: colWidth - 8,
          ellipsis: true,
          lineBreak: false,
        })
      })
      doc.y = y + 18
    })

    if (rows.length === 0) {
      doc.moveDown(1)
      doc.fillColor('#8791A1').fontSize(9).text('No database records matched the selected report filters.')
    }

    doc.end()
  })
}
