import Foundation
import CoreGraphics
import ImageIO
import Accelerate

struct Region: Codable { let x: Double; let y: Double; let width: Double; let height: Double }
struct Capture: Decodable {
    let id: Int
    let page: Int
    let width: Int
    let height: Int
    let rect: Region?
}
struct Reply: Encodable {
    let id: Int
    let image: String?
    let width: Int?
    let height: Int?
    let elapsedMs: Double?
    let scaled: Bool?
    let error: String?
}
enum Failure: Error { case invalidPDF, invalidCapture, allocation, graphics, conversion, encoding }

func emit<T: Encodable>(_ value: T) {
    guard let data = try? JSONEncoder().encode(value) else { return }
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data([10]))
}

func capture(_ request: Capture, document: CGPDFDocument) throws -> Reply {
    let started = ProcessInfo.processInfo.systemUptime
    guard request.page > 0, request.page <= document.numberOfPages,
          request.width > 0, request.width <= 20000, request.height > 0, request.height <= 20000,
          let page = document.page(at: request.page) else { throw Failure.invalidCapture }
    let rect = request.rect ?? Region(x: 0, y: 0, width: 1, height: 1)
    guard [rect.x, rect.y, rect.width, rect.height].allSatisfy({ $0.isFinite }),
          rect.x >= 0, rect.y >= 0, rect.width > 0, rect.height > 0,
          rect.x + rect.width <= 1.000001, rect.y + rect.height <= 1.000001 else {
        throw Failure.invalidCapture
    }
    let cropWidth = max(1, Int((rect.width * Double(request.width)).rounded()))
    let cropHeight = max(1, Int((rect.height * Double(request.height)).rounded()))
    // Bound both the raster and final image allocations, including tall PDFs.
    let rasterScale = min(1, sqrt(8_000_000 / Double(cropWidth * cropHeight)))
    let outputScale = min(1, sqrt(2_000_000 / Double(cropWidth * cropHeight)))
    let rw = max(1, Int((Double(cropWidth) * rasterScale).rounded(.down)))
    let rh = max(1, Int((Double(cropHeight) * rasterScale).rounded(.down)))
    let width = max(1, Int((Double(cropWidth) * outputScale).rounded(.down)))
    let height = max(1, Int((Double(cropHeight) * outputScale).rounded(.down)))
    let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
    let rgba = UnsafeMutableRawPointer.allocate(byteCount: rw * rh * 4, alignment: 64)
    defer { rgba.deallocate() }
    guard let context = CGContext(data: rgba, width: rw, height: rh, bitsPerComponent: 8,
        bytesPerRow: rw * 4, space: colorSpace,
        bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue)
    else { throw Failure.graphics }
    context.setFillColor(CGColor(gray: 1, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: rw, height: rh))
    let fullWidth = Double(request.width) * rasterScale
    let fullHeight = Double(request.height) * rasterScale
    // Core Graphics uses bottom-left PDF coordinates; input crops use top-left.
    context.translateBy(x: -rect.x * fullWidth, y: Double(rh) - (1 - rect.y) * fullHeight)
    let box = page.getBoxRect(.cropBox)
    let rotated = page.rotationAngle % 180 != 0
    let baseWidth = rotated ? box.height : box.width
    let baseHeight = rotated ? box.width : box.height
    guard baseWidth > 0, baseHeight > 0 else { throw Failure.invalidCapture }
    // getDrawingTransform centers small pages without enlarging them. Apply the
    // requested PDF.js viewport scale explicitly before its rotation/box offset.
    context.scaleBy(x: fullWidth / baseWidth, y: fullHeight / baseHeight)
    context.concatenate(page.getDrawingTransform(.cropBox,
        rect: CGRect(x: 0, y: 0, width: baseWidth, height: baseHeight), rotate: 0, preserveAspectRatio: true))
    context.drawPDFPage(page)

    var source = vImage_Buffer(data: rgba, height: vImagePixelCount(rh), width: vImagePixelCount(rw), rowBytes: rw * 4)
    let scaled = rw != width || rh != height
    var resized: UnsafeMutableRawPointer?
    defer { resized?.deallocate() }
    if scaled {
        let pixels = UnsafeMutableRawPointer.allocate(byteCount: width * height * 4, alignment: 64)
        resized = pixels
        var output = vImage_Buffer(data: pixels, height: vImagePixelCount(height), width: vImagePixelCount(width), rowBytes: width * 4)
        guard vImageScale_ARGB8888(&source, &output, nil, vImage_Flags(kvImageHighQualityResampling)) == kvImageNoError
        else { throw Failure.conversion }
        source = output
    }
    // JPEG needs opaque RGB. vImage removes alpha using optimized SIMD kernels.
    var rgb = Data(count: width * height * 3)
    let converted = rgb.withUnsafeMutableBytes { bytes in
        var output = vImage_Buffer(data: bytes.baseAddress!, height: vImagePixelCount(height), width: vImagePixelCount(width), rowBytes: width * 3)
        return vImageConvert_RGBA8888toRGB888(&source, &output, vImage_Flags(kvImageNoFlags))
    }
    guard converted == kvImageNoError, let provider = CGDataProvider(data: rgb as CFData),
          let image = CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 24,
            bytesPerRow: width * 3, space: colorSpace, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue),
            provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent) else { throw Failure.conversion }
    let jpeg = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(jpeg, "public.jpeg" as CFString, 1, nil) else { throw Failure.encoding }
    CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: request.rect == nil ? 0.88 : 0.92] as CFDictionary)
    guard CGImageDestinationFinalize(destination) else { throw Failure.encoding }
    return Reply(id: request.id, image: "data:image/jpeg;base64," + (jpeg as Data).base64EncodedString(),
        width: width, height: height, elapsedMs: (ProcessInfo.processInfo.systemUptime - started) * 1000,
        scaled: scaled, error: nil)
}

guard CommandLine.arguments.count == 2,
      let document = CGPDFDocument(URL(fileURLWithPath: CommandLine.arguments[1]) as CFURL),
      !document.isEncrypted || document.unlockWithPassword("") else {
    emit(["error": "PDF cannot be opened by Core Graphics"])
    exit(1)
}
emit(["ready": "arm64-coregraphics-vimage"])
while let line = readLine() {
    autoreleasepool {
        guard line.utf8.count < 65536,
              let data = line.data(using: .utf8), let request = try? JSONDecoder().decode(Capture.self, from: data) else {
            emit(Reply(id: -1, image: nil, width: nil, height: nil, elapsedMs: nil, scaled: nil, error: "Invalid capture request"))
            return
        }
        do { emit(try capture(request, document: document)) }
        catch { emit(Reply(id: request.id, image: nil, width: nil, height: nil, elapsedMs: nil, scaled: nil, error: "Native PDF capture failed")) }
    }
}
