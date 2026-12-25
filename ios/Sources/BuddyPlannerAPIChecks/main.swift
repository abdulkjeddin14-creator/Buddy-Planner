import Foundation
@_spi(Testing) import BuddyPlannerAPI

final class MockProtocol: URLProtocol {
    static var handler: ((URLRequest) throws -> (HTTPURLResponse, Data))!

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        do {
            let (response, data) = try Self.handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }
    override func stopLoading() {}
}

func bodyData(_ request: URLRequest) -> Data {
    if let data = request.httpBody { return data }
    guard let stream = request.httpBodyStream else { return Data() }
    stream.open()
    defer { stream.close() }
    var data = Data()
    var buffer = [UInt8](repeating: 0, count: 1024)
    while stream.hasBytesAvailable {
        let count = stream.read(&buffer, maxLength: buffer.count)
        guard count > 0 else { break }
        data.append(contentsOf: buffer.prefix(count))
    }
    return data
}

@main struct Checks {
    static func main() async throws {
        for value in ["http://planner.example", "https://user@planner.example", "https://planner.example/path",
                      "https://planner.example/?other=1"] {
            do {
                _ = try PlannerClient(serverURL: URL(string: value)!)
                fatalError("Insecure URL was accepted: \(value)")
            } catch PlannerClientError.invalidServerURL {}
        }
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [MockProtocol.self]
        let client = try PlannerClient(serverURL: URL(string: "https://planner.example")!, configuration: config)
        MockProtocol.handler = { request in
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil,
                                           headerFields: ["Set-Cookie": "planner=example; Path=/; Secure; HttpOnly"])!
            if request.url!.path == "/api/login" {
                precondition(request.httpMethod == "POST")
                precondition(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
                precondition(request.value(forHTTPHeaderField: "Origin") == "https://planner.example")
                let body = try JSONSerialization.jsonObject(with: bodyData(request)) as? [String: String]
                precondition(body?["username"] == "student")
                return (response, Data(#"{"username":"student"}"#.utf8))
            }
            if request.url!.path == "/api/study" {
                precondition(request.value(forHTTPHeaderField: "Origin") == "https://planner.example")
                return (response, Data(#"{"answer":"Start with equal parts."}"#.utf8))
            }
            if request.url!.path == "/api/events" && request.httpMethod == "POST" {
                precondition(request.value(forHTTPHeaderField: "Origin") == "https://planner.example")
                return (HTTPURLResponse(url: request.url!, statusCode: 201, httpVersion: nil, headerFields: nil)!,
                        Data(#"{"id":2}"#.utf8))
            }
            if request.url!.path == "/api/events/1" {
                precondition(request.value(forHTTPHeaderField: "Origin") == "https://planner.example")
                if request.httpMethod == "PUT" {
                    let body = try JSONSerialization.jsonObject(with: bodyData(request)) as! [String: Any]
                    precondition(body["title"] as? String == "Updated")
                    precondition(body["time"] as? String == "10:00")
                    precondition(body["repeat"] as? String == "weekly")
                    precondition(body["remind_minutes"] as? Int == 60)
                } else {
                    precondition(request.httpMethod == "DELETE")
                }
                return (response, Data("{}".utf8))
            }
            precondition(request.url!.path == "/api/events")
            return (response, Data(#"[{"id":1,"title":"Study","date":"2030-01-02","time":"10:00","duration":60,"repeat":"weekly","remind_minutes":60}]"#.utf8))
        }
        let user = try await client.signIn(username: "student", password: "example")
        let events = try await client.events()
        let answer = try await client.study(question: "What is a half?", history: [])
        try await client.addEvent(title: "Reading", date: "2030-01-03")
        try await client.updateEvent(events[0], title: "Updated", date: "2030-01-04")
        try await client.deleteEvent(events[0])
        precondition(user.username == "student" && events.first?.title == "Study")
        precondition(answer == "Start with equal parts.")
        MockProtocol.handler = { request in
            (HTTPURLResponse(url: request.url!, statusCode: 401, httpVersion: nil, headerFields: nil)!,
             Data(#"{"error":"Please sign in."}"#.utf8))
        }
        do {
            _ = try await client.events()
            fatalError("Expected an error")
        } catch let error as PlannerClientError {
            precondition(error == .server(status: 401, message: "Please sign in."))
        }
        print("Native networking checks passed.")
    }
}
