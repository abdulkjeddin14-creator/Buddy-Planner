import Foundation

public struct PlannerEvent: Codable, Equatable, Identifiable {
    public let id: Int
    public let title: String
    public let date: String
    public let time: String?
    public let duration: Int
    public let `repeat`: String
    public let remindMinutes: Int?

    enum CodingKeys: String, CodingKey {
        case id, title, date, time, duration, `repeat`
        case remindMinutes = "remind_minutes"
    }
}

public struct PlannerUser: Decodable {
    public let username: String
    public let email: String?
    public let copilot: Bool?
}

public struct LearningExchange: Codable {
    public let question: String
    public let answer: String

    public init(question: String, answer: String) {
        self.question = question
        self.answer = answer
    }
}

public enum PlannerClientError: Error, Equatable {
    case invalidServerURL
    case badResponse
    case server(status: Int, message: String)
}

private final class SameOriginRedirects: NSObject, URLSessionTaskDelegate {
    let origin: URL

    init(origin: URL) {
        self.origin = origin
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        guard let url = request.url, url.scheme == "https",
              url.host?.lowercased() == origin.host?.lowercased(),
              (url.port ?? 443) == (origin.port ?? 443) else {
            completionHandler(nil)
            return
        }
        completionHandler(request)
    }
}

public final class PlannerClient {
    private let origin: URL
    private let session: URLSession

    public convenience init(serverURL: URL) throws {
        try self.init(serverURL: serverURL, configuration: .ephemeral)
    }

    @_spi(Testing) public init(serverURL: URL, configuration: URLSessionConfiguration) throws {
        guard let components = URLComponents(url: serverURL, resolvingAgainstBaseURL: false),
              components.scheme?.lowercased() == "https", components.host != nil,
              components.user == nil, components.password == nil, components.query == nil,
              components.fragment == nil, components.path.isEmpty || components.path == "/" else {
            throw PlannerClientError.invalidServerURL
        }
        self.origin = serverURL
        configuration.httpCookieAcceptPolicy = .always
        self.session = URLSession(configuration: configuration, delegate: SameOriginRedirects(origin: serverURL),
                                  delegateQueue: nil)
    }

    public func signIn(username: String, password: String) async throws -> PlannerUser {
        try await request("login", method: "POST", body: ["username": username, "password": password])
    }

    public func register(username: String, password: String, invitation: String) async throws -> PlannerUser {
        try await request("register", method: "POST",
                          body: ["username": username, "password": password, "invitation": invitation])
    }

    public func currentUser() async throws -> PlannerUser {
        try await request("me")
    }

    public func events() async throws -> [PlannerEvent] {
        try await request("events")
    }

    public func addEvent(title: String, date: String) async throws {
        struct Payload: Encodable { let title: String; let date: String }
        struct Created: Decodable { let id: Int }
        let _: Created = try await request("events", method: "POST",
                                           data: JSONEncoder().encode(Payload(title: title, date: date)))
    }

    public func updateEvent(_ event: PlannerEvent, title: String, date: String) async throws {
        let updated = PlannerEvent(id: event.id, title: title, date: date, time: event.time,
                                   duration: event.duration, repeat: event.repeat,
                                   remindMinutes: event.remindMinutes)
        let _: EmptyResponse = try await request("events/\(event.id)", method: "PUT",
                                                  data: JSONEncoder().encode(updated))
    }

    public func deleteEvent(_ event: PlannerEvent) async throws {
        let _: EmptyResponse = try await request("events/\(event.id)", method: "DELETE", body: [:])
    }

    public func study(question: String, history: [LearningExchange]) async throws -> String {
        struct Payload: Encodable {
            let question: String
            let history: [LearningExchange]
        }
        struct Answer: Decodable { let answer: String }
        let payload = Payload(question: question, history: Array(history.suffix(4)))
        let answer: Answer = try await request("study", method: "POST", data: JSONEncoder().encode(payload))
        return answer.answer
    }

    public func signOut() async throws {
        let _: EmptyResponse = try await request("logout", method: "POST", body: [:])
        session.invalidateAndCancel()
    }

    private struct EmptyResponse: Decodable {}
    private struct ErrorResponse: Decodable { let error: String }

    private func request<Response: Decodable>(_ path: String, method: String = "GET",
                                               body: [String: String]? = nil) async throws -> Response {
        try await request(path, method: method, data: body.map { try JSONEncoder().encode($0) })
    }

    private func request<Response: Decodable>(_ path: String, method: String,
                                               data: Data?) async throws -> Response {
        let url = origin.appendingPathComponent("api").appendingPathComponent(path)
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.cachePolicy = .reloadIgnoringLocalCacheData
        if let data {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            let host = origin.host!
            let port = origin.port.flatMap { $0 == 443 ? nil : ":\($0)" } ?? ""
            request.setValue("https://\(host.lowercased())\(port)", forHTTPHeaderField: "Origin")
            request.httpBody = data
        }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw PlannerClientError.badResponse }
        guard (200..<300).contains(http.statusCode) else {
            let message = (try? JSONDecoder().decode(ErrorResponse.self, from: data).error) ?? "Request failed."
            throw PlannerClientError.server(status: http.statusCode, message: message)
        }
        return try JSONDecoder().decode(Response.self, from: data)
    }
}
