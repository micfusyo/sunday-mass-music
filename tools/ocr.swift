// OCR an image using Vision. Usage: swift ocr.swift <image> [recognitionLevel]
import Foundation
import Vision
import AppKit

let args = CommandLine.arguments
guard args.count >= 2 else {
    print("usage: swift ocr.swift <image> [accurate|fast]")
    exit(1)
}
let path = args[1]
let level: VNRequestTextRecognitionLevel = (args.count > 2 && args[2] == "fast") ? .fast : .accurate
guard let img = NSImage(contentsOfFile: path),
      let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    FileHandle.standardError.write("cannot load image\n".data(using: .utf8)!)
    exit(2)
}
let request = VNRecognizeTextRequest()
request.recognitionLevel = level
request.recognitionLanguages = ["zh-Hant", "en-US"]
request.usesLanguageCorrection = false
let handler = VNImageRequestHandler(cgImage: cg, options: [:])
try handler.perform([request])
var out: [[String: Any]] = []
for obs in request.results ?? [] {
    guard let cand = obs.topCandidates(1).first else { continue }
    let b = obs.boundingBox
    out.append([
        "text": cand.string,
        "x": b.origin.x,
        "y": b.origin.y,
        "w": b.size.width,
        "h": b.size.height,
    ])
}
let data = try JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted])
FileHandle.standardOutput.write(data)
