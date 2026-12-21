// LOCY — this app was made by Abalayla (Ammar)
#include <jni.h>
#include <android/log.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstring>
#include <mutex>
#include <set>
#include <string>
#include <thread>
#include <vector>

#include "llama.h"

#define LOG_TAG "locy-llama"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN, LOG_TAG, __VA_ARGS__)
#define LDBG(...) __android_log_print(ANDROID_LOG_INFO, "locy-diag", __VA_ARGS__)

namespace {

std::mutex g_mutex;
llama_model *g_model = nullptr;
llama_context *g_ctx = nullptr;
llama_sampler *g_sampler = nullptr;
std::atomic<bool> g_stop{false};
std::atomic<bool> g_busy{false};
std::vector<llama_token> g_prev_tokens;
bool g_prev_valid = false;

void log_callback(ggml_log_level level, const char *text, void *) {
    if (!text) return;
    if (level == GGML_LOG_LEVEL_ERROR) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, "%s", text);
    else if (level == GGML_LOG_LEVEL_WARN) __android_log_print(ANDROID_LOG_WARN, LOG_TAG, "%s", text);
}

struct DiagState {
    std::string modelPath;
    std::string modelName;
    int32_t nCtx = 0;
    int32_t nThreads = 0;
    uint64_t nParams = 0;
    uint64_t sizeBytes = 0;
    int32_t nVocab = 0;
    std::string stopReason = "none";
    int32_t lastPromptTokens = 0;
    int32_t lastGenerated = 0;
};

DiagState g_diag;

size_t utf8_complete_length(const std::string &bytes) {
    if (bytes.empty()) return 0;
    size_t index = bytes.size();
    size_t checked = 0;
    while (index > 0 && checked < 4) {
        unsigned char byte = static_cast<unsigned char>(bytes[index - 1]);
        if ((byte & 0xC0) == 0x80) {
            --index;
            ++checked;
            continue;
        }
        size_t needed = 1;
        if ((byte & 0xE0) == 0xC0) needed = 2;
        else if ((byte & 0xF0) == 0xE0) needed = 3;
        else if ((byte & 0xF8) == 0xF0) needed = 4;
        const size_t available = bytes.size() - index + 1;
        if (available < needed) return index;
        return bytes.size();
    }
    return bytes.size();
}

std::string token_piece(const llama_vocab *vocab, llama_token token) {
    char buffer[256];
    int32_t written = llama_token_to_piece(vocab, token, buffer, sizeof(buffer), 0, true);
    if (written <= 0) return std::string();
    if (written > static_cast<int32_t>(sizeof(buffer))) {
        std::vector<char> big(written + 1, 0);
        written = llama_token_to_piece(vocab, token, big.data(), written, 0, true);
        if (written <= 0) return std::string();
        return std::string(big.data(), written);
    }
    return std::string(buffer, written);
}

struct EngineState {
    int32_t n_ctx = 0;
    int32_t n_ctx_train = 0;
    int32_t n_vocab = 0;
    int32_t n_threads = 0;
    uint64_t n_params = 0;
    uint64_t size_bytes = 0;
    std::string desc;
    std::string chat_template;
};

EngineState state_from(llama_model *model, llama_context *ctx, int32_t threads) {
    EngineState state;
    if (!model) return state;
    state.n_ctx_train = llama_model_n_ctx_train(model);
    state.n_vocab = llama_vocab_n_tokens(llama_model_get_vocab(model));
    state.n_params = llama_model_n_params(model);
    state.size_bytes = llama_model_size(model);
    state.n_threads = threads;
    state.n_ctx = ctx ? static_cast<int32_t>(llama_n_ctx(ctx)) : 0;
    char desc[512] = {0};
    if (llama_model_desc(model, desc, sizeof(desc)) > 0) state.desc = desc;
    const char *tmpl = llama_model_chat_template(model, nullptr);
    if (tmpl) state.chat_template = tmpl;
    else state.chat_template = "chatml";
    return state;
}

void release_all() {
    if (g_sampler) { llama_sampler_free(g_sampler); g_sampler = nullptr; }
    if (g_ctx) { llama_free(g_ctx); g_ctx = nullptr; }
    if (g_model) { llama_model_free(g_model); g_model = nullptr; }
    g_prev_tokens.clear();
    g_prev_valid = false;
}

}

extern "C" JNIEXPORT void JNICALL
Java_com_locy_app_LlamaEngine_nativeInit(JNIEnv *, jclass) {
    llama_log_set(log_callback, nullptr);
    llama_backend_init();
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_locy_app_LlamaEngine_nativeSystemInfo(JNIEnv *env, jclass) {
    return env->NewStringUTF(llama_print_system_info());
}

extern "C" JNIEXPORT jlong JNICALL
Java_com_locy_app_LlamaEngine_nativeLoad(JNIEnv *env, jclass, jstring jpath, jint threads, jint context) {
    g_stop.store(true);
    std::lock_guard<std::mutex> guard(g_mutex);
    release_all();

    const char *path = env->GetStringUTFChars(jpath, nullptr);
    const std::string modelPath = path ? path : "";
    LOGI("Loading model: %s threads=%d context=%d", modelPath.c_str(), threads, context);

    llama_model_params model_params = llama_model_default_params();
    model_params.n_gpu_layers = 0;
    model_params.load_mode = LLAMA_LOAD_MODE_AUTO;

    llama_model *model = llama_model_load_from_file(modelPath.c_str(), model_params);
    env->ReleaseStringUTFChars(jpath, path);
    if (!model) {
        LOGE("Model load failed");
        return 0;
    }

    const int32_t trained = llama_model_n_ctx_train(model);
    int32_t wanted = context > 0 ? context : 4096;
    if (trained > 0 && wanted > trained) wanted = trained;
    if (wanted < 512) wanted = 512;

    llama_context_params ctx_params = llama_context_default_params();
    ctx_params.n_ctx = wanted;
    ctx_params.n_batch = 256;
    ctx_params.n_ubatch = 256;
    ctx_params.n_threads = threads;
    {
        const int hc = static_cast<int>(std::thread::hardware_concurrency());
        ctx_params.n_threads_batch = std::max(threads, std::min(8, hc > 0 ? hc : threads));
    }
    ctx_params.type_k = GGML_TYPE_Q8_0;
    ctx_params.type_v = GGML_TYPE_Q8_0;
    ctx_params.flash_attn_type = LLAMA_FLASH_ATTN_TYPE_AUTO;

    llama_context *ctx = llama_init_from_model(model, ctx_params);
    if (!ctx) {
        LOGE("Context creation failed");
        llama_model_free(model);
        return 0;
    }

    g_model = model;
    g_ctx = ctx;

    g_diag.modelPath = modelPath;
    g_diag.modelName = modelPath;
    size_t slash = g_diag.modelName.find_last_of('/');
    if (slash != std::string::npos) g_diag.modelName = g_diag.modelName.substr(slash + 1);
    g_diag.sizeBytes = llama_model_size(model);
    g_diag.nParams = llama_model_n_params(model);
    g_diag.nCtx = wanted;
    g_diag.nThreads = threads;
    g_diag.stopReason = "none";
    g_diag.lastGenerated = 0;
    g_diag.lastPromptTokens = 0;
    LOGI("Model ready: ctx=%d threads=%d params=%llu size=%llu",
         wanted, threads,
         static_cast<unsigned long long>(g_diag.nParams),
         static_cast<unsigned long long>(g_diag.sizeBytes));
    return reinterpret_cast<jlong>(model);
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_locy_app_LlamaEngine_nativeInfo(JNIEnv *env, jclass) {
    std::lock_guard<std::mutex> guard(g_mutex);
    if (!g_model) return env->NewStringUTF("{}");
    EngineState state = state_from(g_model, g_ctx, 0);
    std::string json = "{";
    json += "\"context\":" + std::to_string(state.n_ctx);
    json += ",\"contextTrain\":" + std::to_string(state.n_ctx_train);
    json += ",\"vocab\":" + std::to_string(state.n_vocab);
    json += ",\"params\":" + std::to_string(state.n_params);
    json += ",\"size\":" + std::to_string(state.size_bytes);
    json += ",\"desc\":\"";
    for (char c : state.desc) {
        if (c == '"' || c == '\\') json += '\\';
        if (static_cast<unsigned char>(c) >= 0x20) json += c;
    }
    json += "\"}";
    return env->NewStringUTF(json.c_str());
}

extern "C" JNIEXPORT void JNICALL
Java_com_locy_app_LlamaEngine_nativeUnload(JNIEnv *, jclass) {
    g_stop.store(true);
    std::lock_guard<std::mutex> guard(g_mutex);
    LOGI("Unloading model");
    if (g_sampler) { llama_sampler_free(g_sampler); g_sampler = nullptr; }
    if (g_ctx) { llama_free(g_ctx); g_ctx = nullptr; }
    if (g_model) { llama_model_free(g_model); g_model = nullptr; }
    g_prev_tokens.clear();
    g_prev_valid = false;
}

extern "C" JNIEXPORT void JNICALL
Java_com_locy_app_LlamaEngine_nativeStop(JNIEnv *, jclass) {
    g_stop.store(true);
    LOGI("Stop requested");
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_locy_app_LlamaEngine_nativeBusy(JNIEnv *, jclass) {
    return g_busy.load() ? JNI_TRUE : JNI_FALSE;
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_locy_app_LlamaEngine_nativeChat(
        JNIEnv *env, jclass,
        jobjectArray roles,
        jobjectArray contents,
        jstring jsystem,
        jint max_tokens,
        jfloat temperature,
        jfloat top_p,
        jint seed,
        jobject sink) {

    std::lock_guard<std::mutex> guard(g_mutex);
    if (!g_model || !g_ctx) {
        g_diag.stopReason = "no_model";
        return env->NewStringUTF("No model is loaded.");
    }

    g_stop.store(false);
    g_busy.store(true);
    const auto chat_started = std::chrono::steady_clock::now();
    LOGI("chat start max_tokens=%d", static_cast<int>(max_tokens));

    const llama_vocab *vocab = llama_model_get_vocab(g_model);
    const int32_t n_ctx = static_cast<int32_t>(llama_n_ctx(g_ctx));
    const int32_t n_tokens_max = static_cast<int32_t>(max_tokens > 0 ? max_tokens : 512);

    const jsize count = env->GetArrayLength(roles);
    std::vector<std::string> role_storage;
    std::vector<std::string> content_storage;
    role_storage.reserve(count + 1);
    content_storage.reserve(count + 1);

    if (jsystem) {
        const char *system = env->GetStringUTFChars(jsystem, nullptr);
        if (system && system[0]) {
            role_storage.emplace_back("system");
            content_storage.emplace_back(system);
        }
        if (system) env->ReleaseStringUTFChars(jsystem, system);
    }
    for (jsize i = 0; i < count; ++i) {
        auto role = static_cast<jstring>(env->GetObjectArrayElement(roles, i));
        auto content = static_cast<jstring>(env->GetObjectArrayElement(contents, i));
        const char *role_chars = env->GetStringUTFChars(role, nullptr);
        const char *content_chars = env->GetStringUTFChars(content, nullptr);
        role_storage.emplace_back(role_chars ? role_chars : "user");
        content_storage.emplace_back(content_chars ? content_chars : "");
        env->ReleaseStringUTFChars(role, role_chars);
        env->ReleaseStringUTFChars(content, content_chars);
        env->DeleteLocalRef(role);
        env->DeleteLocalRef(content);
    }

    const char *tmpl_chars = llama_model_chat_template(g_model, nullptr);
    std::string tmpl = tmpl_chars ? tmpl_chars : "chatml";

    std::vector<llama_chat_message> messages;
    messages.reserve(role_storage.size());
    for (size_t i = 0; i < role_storage.size(); ++i) {
        messages.push_back({role_storage[i].c_str(), content_storage[i].c_str()});
    }

    std::string prompt_text;
    const bool chatml_family = tmpl.find("<|im_start|>") != std::string::npos;
    if (chatml_family) {
        const bool thinking = tmpl.find("<think>") != std::string::npos;
        const bool qwen3_no_think = tmpl.find("enable_thinking") != std::string::npos;
        const std::string bos_piece = [](const llama_vocab *v) {
            if (const llama_token bos = llama_vocab_bos(v); bos >= 0) return token_piece(v, bos);
            return std::string();
        }(vocab);
        prompt_text = bos_piece;
        for (size_t i = 0; i < role_storage.size(); ++i) {
            prompt_text += "<|im_start|>" + role_storage[i] + "\n" + content_storage[i] + "<|im_end|>\n";
        }
        prompt_text += "<|im_start|>assistant\n";
        if (qwen3_no_think) prompt_text += " thinking\n\n</think>\n\n";
        else if (thinking) prompt_text += "<think></think>";
    } else {
        int32_t needed = llama_chat_apply_template(tmpl.c_str(), messages.data(), messages.size(), true, nullptr, 0);
        if (needed < 0) {
            needed = llama_chat_apply_template("chatml", messages.data(), messages.size(), true, nullptr, 0);
        }
        if (needed <= 0) {
            g_diag.stopReason = "template_failed";
            g_busy.store(false);
            return env->NewStringUTF("The chat template could not be applied.");
        }
        std::vector<char> prompt(static_cast<size_t>(needed) + 1, 0);
        llama_chat_apply_template(tmpl.c_str(), messages.data(), messages.size(), true, prompt.data(), needed + 1);
        prompt_text = prompt.data();

        if (tmpl.find("<think>") != std::string::npos) {
            std::string tail = prompt_text;
            while (!tail.empty() && (tail.back() == '\n' || tail.back() == ' ' ||
                   tail.back() == '\t' || tail.back() == '\r')) tail.pop_back();
            if (tail.size() >= 7 && tail.compare(tail.size() - 7, 7, "<think>") == 0) {
                prompt_text += "</think>\n";
            }
        }

        if (const llama_token bos_token = llama_vocab_bos(vocab); bos_token >= 0) {
            const std::string bos = token_piece(vocab, bos_token);
            if (!bos.empty() && prompt_text.compare(0, bos.size(), bos) != 0) {
                prompt_text = bos + prompt_text;
            }
        }
    }

#ifndef NDEBUG
    const std::string prompt_log = prompt_text.substr(0, std::min<size_t>(240, prompt_text.size()));
    std::string log_copy = prompt_log;
    for (char &c : log_copy) if (c == '\n' || c == '\r') c = ' ';
    LOGI("prompt[%zu bytes]: %s", prompt_text.size(), log_copy.c_str());
    {
        std::string escaped;
        escaped.reserve(prompt_text.size() * 2);
        for (unsigned char byte : prompt_text) {
            switch (byte) {
                case '\n': escaped += "\\n"; break;
                case '\r': escaped += "\\r"; break;
                case '\t': escaped += "\\t"; break;
                case '\\': escaped += "\\\\"; break;
                case '"': escaped += "\\\""; break;
                default:
                    if (byte >= 0x20 && byte < 0x7f) escaped += static_cast<char>(byte);
                    else { char buf[8]; snprintf(buf, sizeof(buf), "\\x%02X", byte); escaped += buf; }
            }
        }
        LDBG("prompt-bytes=%s", escaped.c_str());
    }
#endif

    g_diag.lastPromptTokens = -llama_tokenize(vocab, prompt_text.c_str(),
        static_cast<int32_t>(prompt_text.size()), nullptr, 0, false, true);

    int32_t n_prompt = -llama_tokenize(vocab, prompt_text.c_str(), static_cast<int32_t>(prompt_text.size()), nullptr, 0, false, true);
    if (n_prompt <= 0) {
        g_diag.stopReason = "tokenize_failed";
        g_busy.store(false);
        return env->NewStringUTF("The prompt could not be tokenized.");
    }
    std::vector<llama_token> tokens(static_cast<size_t>(n_prompt));
    if (llama_tokenize(vocab, prompt_text.c_str(), static_cast<int32_t>(prompt_text.size()), tokens.data(), n_prompt, false, true) < 0) {
        g_diag.stopReason = "tokenize_failed";
        g_busy.store(false);
        return env->NewStringUTF("The prompt could not be tokenized.");
    }
#ifndef NDEBUG
    {
        std::string ids;
        ids.reserve(tokens.size() * 8);
        for (size_t i = 0; i < tokens.size(); ++i) {
            char buf[16];
            snprintf(buf, sizeof(buf), "%d,", tokens[i]);
            ids += buf;
        }
        LDBG("prompt-tokens[%zu]=%s", tokens.size(), ids.c_str());
    }
#endif

    size_t system_keep = 0;
    if (chatml_family) {
        size_t system_end = prompt_text.find("<|im_end|>\n");
        if (system_end != std::string::npos) {
            system_keep = static_cast<size_t>(-llama_tokenize(vocab, prompt_text.c_str(),
                static_cast<int32_t>(system_end + 11), nullptr, 0, false, true));
        }
    }
    const int32_t room = n_ctx - n_tokens_max;
    if (static_cast<int32_t>(tokens.size()) > room && room > 64) {
        const int32_t drop = static_cast<int32_t>(tokens.size()) - room;
        if (system_keep > 0 && system_keep < static_cast<size_t>(room)) {
            tokens.erase(tokens.begin() + system_keep, tokens.begin() + system_keep + drop);
        } else if (system_keep == 0) {
            tokens.erase(tokens.begin(), tokens.begin() + drop);
        }
    }
    if (static_cast<int32_t>(tokens.size()) >= n_ctx - 8) {
        g_diag.stopReason = "context_too_long";
        g_busy.store(false);
        return env->NewStringUTF("The conversation is longer than the context window.");
    }

    if (g_sampler) { llama_sampler_free(g_sampler); g_sampler = nullptr; }
    auto chain_params = llama_sampler_chain_default_params();
    chain_params.no_perf = true;
    g_sampler = llama_sampler_chain_init(chain_params);
    llama_sampler_chain_add(g_sampler, llama_sampler_init_penalties(
            llama_vocab_n_tokens(vocab),
            192,
            1.07f,
            0.0f,
            0.12f));
    const char *breakers[] = {"\n", "\n\n", ".", ",", "?", "!", ";", ":", "-", "*", "\"", "(", ")", "[", "]", " "};
    llama_sampler_chain_add(g_sampler, llama_sampler_init_dry(
            vocab,
            0.8f,
            1.75f,
            3,
            128,
            breakers,
            sizeof(breakers) / sizeof(breakers[0])));
    llama_sampler_chain_add(g_sampler, llama_sampler_init_top_k(40));
    llama_sampler_chain_add(g_sampler, llama_sampler_init_top_p(top_p > 0 ? top_p : 0.95f, 1));
    llama_sampler_chain_add(g_sampler, llama_sampler_init_min_p(0.05f, 1));
    llama_sampler_chain_add(g_sampler, llama_sampler_init_temp(temperature > 0 ? temperature : 0.3f));
    if (temperature <= 0.0001f) {
        llama_sampler_chain_add(g_sampler, llama_sampler_init_greedy());
    } else {
        llama_sampler_chain_add(g_sampler, llama_sampler_init_dist(seed > 0 ? static_cast<uint32_t>(seed) : 1234u));
    }

    size_t reuse_keep = 0;
    bool reuse_ctx = false;
    if (g_ctx && g_prev_valid && !g_prev_tokens.empty()) {
        size_t common = 0;
        const size_t limit = std::min(g_prev_tokens.size(), tokens.size());
        while (common < limit && g_prev_tokens[common] == tokens[common]) ++common;
        const size_t keep = std::min(common, tokens.size() > 0 ? tokens.size() - 1 : 0);
        if (keep >= 256 &&
            llama_memory_seq_rm(llama_get_memory(g_ctx), 0, (llama_pos)keep, -1)) {
            reuse_ctx = true;
            reuse_keep = keep;
            LOGI("chat prefix reuse keep=%zu of %zu", keep, tokens.size());
        }
    }
    if (!reuse_ctx) {
        const int32_t ctx_n = g_diag.nCtx > 0 ? g_diag.nCtx : 2048;
        const int32_t thread_n = std::max(1, g_diag.nThreads > 0 ? g_diag.nThreads : 4);
        llama_context_params ctx2 = llama_context_default_params();
        ctx2.n_ctx = static_cast<uint32_t>(ctx_n);
        ctx2.n_batch = 256;
        ctx2.n_ubatch = 256;
        ctx2.n_threads = thread_n;
        const int hc = static_cast<int>(std::thread::hardware_concurrency());
        ctx2.n_threads_batch = std::max(thread_n, std::min(6, hc > 0 ? hc - 1 : thread_n));
        ctx2.flash_attn_type = LLAMA_FLASH_ATTN_TYPE_AUTO;
        ctx2.type_k = GGML_TYPE_Q8_0;
        ctx2.type_v = GGML_TYPE_Q8_0;
        if (g_ctx) {
            llama_free(g_ctx);
            g_ctx = nullptr;
        }
        g_prev_tokens.clear();
        g_prev_valid = false;
        g_ctx = llama_init_from_model(g_model, ctx2);
        if (!g_ctx) {
            g_diag.stopReason = "context_rebuild_failed";
            g_busy.store(false);
            return env->NewStringUTF("The model could not prepare memory for the next reply.");
        }
    }

    jclass sink_class = env->GetObjectClass(sink);
    jmethodID emit_id = env->GetMethodID(sink_class, "emit", "(Ljava/lang/String;)V");
    jmethodID stats_id = env->GetMethodID(sink_class, "stats", "(IIIJ)V");

    LOGI("chat prefill tokens=%d from=%zu ctx=%d threads=%d", static_cast<int>(tokens.size()), reuse_keep, n_ctx, g_diag.nThreads);
    const auto started = std::chrono::steady_clock::now();
    int64_t first_token_us = 0;
    std::string pending;
    std::string full;
    int32_t generated = 0;

    const int32_t total_tokens = static_cast<int32_t>(tokens.size());
    const int32_t from = static_cast<int32_t>(reuse_keep);
    llama_batch batch = llama_batch_get_one(tokens.data() + from, total_tokens - from);
    const int32_t n_batch = static_cast<int32_t>(llama_n_batch(g_ctx));
    if (n_batch > 0 && total_tokens - from > n_batch) {
        int32_t offset = from;
        while (offset < total_tokens) {
            if (g_stop.load()) {
                g_diag.stopReason = "stopped";
                g_prev_valid = false;
                g_busy.store(false);
                return env->NewStringUTF("");
            }
            const int32_t chunk = std::min<int32_t>(n_batch, total_tokens - offset);
            batch = llama_batch_get_one(tokens.data() + offset, chunk);
            if (llama_decode(g_ctx, batch) != 0) {
                g_diag.stopReason = "prefill_decode_failed";
                g_prev_valid = false;
                g_busy.store(false);
                return env->NewStringUTF("The model could not process the prompt. It may not fit in memory.");
            }
            offset += chunk;
        }
    } else if (from < total_tokens && llama_decode(g_ctx, batch) != 0) {
        g_diag.stopReason = "prefill_decode_failed";
        g_prev_valid = false;
        g_busy.store(false);
        return env->NewStringUTF("The model could not process the prompt. It may not fit in memory.");
    }
    g_prev_tokens = tokens;
    g_prev_valid = true;
    const long long prefill_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now() - chat_started).count();
    LOGI("chat prefill done in %lldms tokens=%d", prefill_ms, static_cast<int>(tokens.size()));

    std::string loop_stop_reason = "eog";
    while (generated < n_tokens_max && !g_stop.load()) {
        llama_token token = llama_sampler_sample(g_sampler, g_ctx, -1);

#ifndef NDEBUG
        if (generated < 64) {
            const float * logits = llama_get_logits_ith(g_ctx, -1);
            float top1 = -1e30f, top2 = -1e30f;
            if (logits) {
                for (int32_t v = 0; v < std::min<int32_t>(llama_vocab_n_tokens(vocab), 128256); ++v) {
                    if (logits[v] > top1) { top2 = top1; top1 = logits[v]; }
                    else if (logits[v] > top2) { top2 = logits[v]; }
                }
            }
            std::string piece = token_piece(vocab, token);
            for (char &c : piece) if (c == '\n') c = ' ';
            LDBG("sample#%d token=%d piece=\"%s\" top1=%.2f top2=%.2f gap=%.2f", generated, token, piece.c_str(), top1, top2, top1 - top2);
        }
#endif

        if (llama_vocab_is_eog(vocab, token) || token == llama_vocab_eos(vocab)) break;

        pending += token_piece(vocab, token);
        const size_t complete = utf8_complete_length(pending);
        if (complete > 0) {
            std::string ready = pending.substr(0, complete);
            pending.erase(0, complete);
            full += ready;
            if (first_token_us == 0) {
                first_token_us = std::chrono::duration_cast<std::chrono::microseconds>(
                        std::chrono::steady_clock::now() - started).count();
            }
            jstring piece = env->NewStringUTF(ready.c_str());
            env->CallVoidMethod(sink, emit_id, piece);
            env->DeleteLocalRef(piece);
        }

        ++generated;
        batch = llama_batch_get_one(&token, 1);
        if (llama_decode(g_ctx, batch) != 0) {
            loop_stop_reason = "decode_failed";
            break;
        }
    }

    if (!pending.empty()) {
        full += pending;
        jstring piece = env->NewStringUTF(pending.c_str());
        env->CallVoidMethod(sink, emit_id, piece);
        env->DeleteLocalRef(piece);
    }

    g_diag.lastGenerated = generated;
    if (g_stop.load()) g_diag.stopReason = "stopped";
    else if (generated >= n_tokens_max) g_diag.stopReason = "max_tokens";
    else g_diag.stopReason = loop_stop_reason;

    const int64_t total_us = std::chrono::duration_cast<std::chrono::microseconds>(
            std::chrono::steady_clock::now() - started).count();
    LOGI("chat finished generated=%d reason=%s tokens=%d elapsedMs=%lld firstTokenMs=%lld",
         generated, g_diag.stopReason.c_str(), static_cast<int>(tokens.size()),
         static_cast<long long>(total_us / 1000), static_cast<long long>(first_token_us / 1000));
    env->CallVoidMethod(sink, stats_id,
                        static_cast<jint>(tokens.size()),
                        static_cast<jint>(generated),
                        static_cast<jint>(first_token_us / 1000),
                        static_cast<jlong>(total_us / 1000));

    g_busy.store(false);
    return env->NewStringUTF("");
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_locy_app_LlamaEngine_nativeDiag(JNIEnv *env, jclass) {
    std::lock_guard<std::mutex> guard(g_mutex);
    std::string json = "{";
    json += "\"loaded\":";
    json += g_model ? "true" : "false";
    json += ",\"path\":\"";
    for (char c : g_diag.modelPath) {
        if (c == '"' || c == '\\') json += '\\';
        if (static_cast<unsigned char>(c) >= 0x20) json += c;
    }
    json += "\",\"model\":\"";
    for (char c : g_diag.modelName) {
        if (c == '"' || c == '\\') json += '\\';
        if (static_cast<unsigned char>(c) >= 0x20) json += c;
    }
    json += "\",\"context\":" + std::to_string(g_diag.nCtx);
    json += ",\"threads\":" + std::to_string(g_diag.nThreads);
    json += ",\"params\":" + std::to_string(g_diag.nParams);
    json += ",\"sizeBytes\":" + std::to_string(g_diag.sizeBytes);
    json += ",\"promptTokens\":" + std::to_string(g_diag.lastPromptTokens);
    json += ",\"generatedTokens\":" + std::to_string(g_diag.lastGenerated);
    json += ",\"stopReason\":\"";
    json += g_diag.stopReason;
    json += "\"}";
    return env->NewStringUTF(json.c_str());
}
