# This application uses OpenSSL in its native TLS transport. A gRPC package
# exporting its own unprefixed SSL/Crypto implementation must not enter the same
# executable: hiding archive exports does not prevent local symbol resolution.
function(webserver_require_compatible_grpc_tls)
    if(NOT TARGET OpenSSL::SSL OR NOT TARGET OpenSSL::Crypto)
        message(FATAL_ERROR "Native TLS requires the selected OpenSSL targets before checking gRPC")
    endif()
    foreach(bundled_target IN ITEMS gRPC::SSL gRPC::Crypto gRPC::ssl gRPC::crypto)
        if(TARGET "${bundled_target}")
            message(FATAL_ERROR
                "Incompatible gRPC TLS provider: ${bundled_target} bundles a second SSL/Crypto implementation. "
                "The native TLS transport already uses OpenSSL; mixing it with bundled BoringSSL can crash at startup. "
                "Rebuild the approved gRPC version with -DgRPC_SSL_PROVIDER=package, using the same OpenSSL headers "
                "and libraries as this application. Do not disable TLS or remove certificate verification.")
        endif()
    endforeach()
    # Imported targets alone cannot prove that their binaries were built with
    # the selected headers. Compile AND link against the real transitive usage
    # requirements; never run the probe or establish a network connection.
    get_property(enabled_languages GLOBAL PROPERTY ENABLED_LANGUAGES)
    if("CXX" IN_LIST enabled_languages)
        include(CMakePushCheckState)
        include(CheckCXXSourceCompiles)
        cmake_push_check_state(RESET)
        set(CMAKE_TRY_COMPILE_TARGET_TYPE EXECUTABLE)
        set(CMAKE_REQUIRED_LIBRARIES
            gRPC::grpc++ OpenSSL::SSL OpenSSL::Crypto)
        # Recheck after SDK/package changes; an earlier cache hit is not evidence.
        unset(WEBSERVER_GRPC_TLS_LINKS)
        unset(WEBSERVER_GRPC_TLS_LINKS CACHE)
        check_cxx_source_compiles([=[
#include <openssl/ssl.h>
#ifdef OPENSSL_IS_BORINGSSL
#error Native TLS requires OpenSSL headers, not BoringSSL headers
#endif
#include <grpcpp/create_channel.h>
#include <grpcpp/security/credentials.h>
int main()
{
    auto channel = grpc::CreateChannel(
        "unused.invalid:1", grpc::SslCredentials(grpc::SslCredentialsOptions{}));
    SSL_CTX *context = SSL_CTX_new(TLS_method());
    SSL_CTX_free(context);
    return channel ? 0 : 1;
}
]=] WEBSERVER_GRPC_TLS_LINKS)
        cmake_pop_check_state()
        if(NOT WEBSERVER_GRPC_TLS_LINKS)
            message(FATAL_ERROR
                "Incompatible gRPC TLS compile/link inputs. Check the compiler's actual "
                "OpenSSL header search order and the gRPC library ABI, not only CMake cache paths. "
                "A shared dependency prefix may shadow system OpenSSL with BoringSSL headers. "
                "Rebuild gRPC with gRPC_SSL_PROVIDER=package and matching OpenSSL headers/libraries. "
                "Do not mix TLS providers or disable certificate verification. "
                "See the compiler probe output in the build's CMakeFiles directory.")
        endif()
    endif()
endfunction()
