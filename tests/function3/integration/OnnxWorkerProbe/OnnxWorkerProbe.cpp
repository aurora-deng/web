#include "web_learning.grpc.pb.h"

#include <grpcpp/grpcpp.h>

#include <chrono>
#include <cstdlib>
#include <iostream>
#include <string>

namespace {
using namespace std::chrono_literals;
using webtest::rpc::v1::OnnxInferenceService;
using webtest::rpc::v1::OnnxValidateReply;
using webtest::rpc::v1::OnnxValidateRequest;

int failure(const char* stage) {
    std::cerr << stage << '\n';
    return 1;
}
}

int main(int argc, char** argv) {
    if (argc != 1 && argc != 2) return failure("invalid-probe-arguments");
    const auto* token = std::getenv("WEB_PHASE11_ONNX_RPC_TOKEN");
    if (!token || !*token) return failure("missing-probe-token");
    const auto channel = grpc::CreateChannel("127.0.0.1:50061", grpc::InsecureChannelCredentials());
    if (!channel->WaitForConnected(std::chrono::system_clock::now() + 8s))
        return failure("loopback-connect");
    const auto stub = OnnxInferenceService::NewStub(channel);
    const auto validate = [&](const OnnxValidateRequest& request, OnnxValidateReply& reply, bool authorized) {
        grpc::ClientContext context;
        context.set_deadline(std::chrono::system_clock::now() + 4s);
        if (authorized) context.AddMetadata("authorization", std::string("Bearer ") + token);
        return stub->Validate(&context, request, &reply);
    };

    OnnxValidateRequest request;
    OnnxValidateReply reply;
    if (validate(request, reply, false).error_code() != grpc::StatusCode::UNAUTHENTICATED)
        return failure("missing-token");
    if (validate(request, reply, true).error_code() != grpc::StatusCode::INVALID_ARGUMENT)
        return failure("missing-artifact-and-checksum");
    request.set_version_id(1);
    request.set_node_id(1);
    request.set_model_artifact("synthetic-missing");
    request.set_model_checksum("sha256-tree-v1:" + std::string(64, '0'));
    if (!validate(request, reply, true).ok() || reply.valid() || reply.error().empty())
        return failure("typed-model-validation");
    std::cout << "authorized-model-validation-roundtrip\n";

    if (argc == 1) return 0;
    request.set_model_artifact("reviewed-onnx");
    if (!validate(request, reply, true).ok() || reply.valid() || reply.error().empty())
        return failure("changed-model-checksum");
    request.set_model_checksum(argv[1]);
    if (!validate(request, reply, true).ok() || !reply.valid() || !reply.error().empty())
        return failure("approved-model-validation");

    webtest::rpc::v1::OnnxGenerateRequest generation;
    generation.set_request_id("native-docker-probe");
    generation.set_model_node(1);
    generation.set_model_artifact(request.model_artifact());
    generation.set_model_checksum(request.model_checksum());
    generation.set_max_output_tokens(12);
    auto* prompt = generation.add_messages();
    prompt->set_role("user");
    // The test decoder has only 1000 embedding rows. Use its low-ID ASCII input.
    prompt->set_content("A");
    grpc::ClientContext context;
    context.set_deadline(std::chrono::system_clock::now() + 22s);
    context.AddMetadata("authorization", std::string("Bearer ") + token);
    auto stream = stub->Generate(&context, generation);
    webtest::rpc::v1::OnnxGenerateEvent event;
    int pieces = 0;
    bool completed = false;
    while (stream->Read(&event)) {
        if (completed) return failure("event-after-completion");
        if (event.has_token() && !event.token().empty()) {
            if (++pieces > 12) return failure("generation-above-budget");
        } else if (event.has_completed() && event.completed().success() &&
                   !event.completed().cancelled() && event.completed().error().empty()) {
            completed = true;
        } else {
            return failure("unexpected-generation-event");
        }
    }
    if (!stream->Finish().ok() || !completed || pieces == 0) return failure("generation-did-not-complete");
    std::cout << "verified-model-generation-roundtrip\n";
}
