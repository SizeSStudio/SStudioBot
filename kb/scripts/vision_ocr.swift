import Foundation
import PDFKit
import Vision
import AppKit

// Fast native macOS Apple Vision OCR for scanned PDFs (zh-Hans + en-US, zero external deps).
// Usage: vision-ocr <pdf-path> [max-pages]
guard CommandLine.arguments.count >= 2 else {
    fputs("Usage: vision-ocr <pdf-path> [max-pages]\n", stderr)
    exit(1)
}
let path = CommandLine.arguments[1]
let maxPages = CommandLine.arguments.count >= 3 ? (Int(CommandLine.arguments[2]) ?? 10) : 10
guard let doc = PDFDocument(url: URL(fileURLWithPath: path)) else {
    fputs("Cannot open PDF\n", stderr)
    exit(2)
}

var output: [String] = []
let count = min(doc.pageCount, maxPages)
for i in 0..<count {
    guard let page = doc.page(at: i) else { continue }
    let rect = page.bounds(for: .mediaBox)
    let scale: CGFloat = 2.0
    let size = NSSize(width: min(rect.width * scale, 2400), height: min(rect.height * scale, 3200))
    let img = page.thumbnail(of: size, for: .mediaBox)
    guard let tiff = img.tiffRepresentation,
          let rep = NSBitmapImageRep(data: tiff),
          let cgImg = rep.cgImage else { continue }

    let req = VNRecognizeTextRequest()
    req.recognitionLevel = .accurate
    req.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]
    req.usesLanguageCorrection = true

    let handler = VNImageRequestHandler(cgImage: cgImg, options: [:])
    do {
        try handler.perform([req])
        let lines = (req.results ?? []).compactMap { $0.topCandidates(1).first?.string }
        if !lines.isEmpty {
            output.append("## Page \(i + 1) (OCR)\n" + lines.joined(separator: "\n"))
        }
    } catch {
        continue
    }
}
print(output.joined(separator: "\n\n"))
