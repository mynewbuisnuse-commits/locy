// LOCY — this app was made by Abalayla (Ammar)
#include <jni.h>
#include <android/log.h>

#include <algorithm>
#include <cstring>
#include <mutex>
#include <string>
#include <vector>

#include "llama.h"
#include "mtmd.h"
#include "mtmd-helper.h"

#define LOG_TAG "locy-vision"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

namespace {

std::mutex g_vision_mutex;
llama_model * g_vlm_model = nullptr;
llama_context * g_vlm_ctx = nullptr;
mtmd_context * g_mtmd = nullptr;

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
    return std::string(buffer, static_cast<size_t>(written));
}

}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_locy_app_LlamaEngine_nativeLoadVision(
        JNIEnv *env, jclass,
        jstring jmodel, jstring jprojector, jint threads, jint context) {
    std::lock_guard<std::mutex> guard(g_vision_mutex);
    const char *model_path = env->GetStringUTFChars(jmodel, nullptr);
    const char *proj_path = env->GetStringUTFChars(jprojector, nullptr);
    if (!model_path || !proj_path) {
        if (model_path) env->ReleaseStringUTFChars(jmodel, model_path);
        if (proj_path) env->ReleaseStringUTFChars(jprojector, proj_path);
        return JNI_FALSE;
    }

    if (g_mtmd) { mtmd_free(g_mtmd); g_mtmd = nullptr; }
    if (g_vlm_ctx) { llama_free(g_vlm_ctx); g_vlm_ctx = nullptr; }
    if (g_vlm_model) { llama_model_free(g_vlm_model); g_vlm_model = nullptr; }

    llama_model_params mparams = llama_model_default_params();
    mparams.n_gpu_layers = 0;
    g_vlm_model = llama_model_load_from_file(model_path, mparams);
    if (!g_vlm_model) {
        LOGE("could not load vision model: %s", model_path);
        env->ReleaseStringUTFChars(jmodel, model_path);
        env->ReleaseStringUTFChars(jprojector, proj_path);
        return JNI_FALSE;
    }

    llama_context_params cparams = llama_context_default_params();
    cparams.n_ctx = context > 0 ? static_cast<uint32_t>(context) : 2048;
    cparams.n_batch = 256;
    cparams.n_ubatch = 128;
    cparams.n_threads = threads > 0 ? threads : 4;
    cparams.n_threads_batch = threads > 0 ? threads : 4;
    g_vlm_ctx = llama_init_from_model(g_vlm_model, cparams);
    if (!g_vlm_ctx) {
        llama_model_free(g_vlm_model);
        g_vlm_model = nullptr;
        env->ReleaseStringUTFChars(jmodel, model_path);
        env->ReleaseStringUTFChars(jprojector, proj_path);
        return JNI_FALSE;
    }

    mtmd_context_params vparams = mtmd_context_params_default();
    vparams.use_gpu = false;
    vparams.print_timings = false;
    vparams.warmup = false;
    vparams.n_threads = threads > 0 ? threads : 4;
    vparams.batch_max_tokens = 256;
    g_mtmd = mtmd_init_from_file(proj_path, g_vlm_model, vparams);
    env->ReleaseStringUTFChars(jmodel, model_path);
    env->ReleaseStringUTFChars(jprojector, proj_path);
    if (!g_mtmd) {
        LOGE("could not load the vision projector");
        llama_free(g_vlm_ctx); g_vlm_ctx = nullptr;
        llama_model_free(g_vlm_model); g_vlm_model = nullptr;
        return JNI_FALSE;
    }
    LOGI("vision model ready");
    return JNI_TRUE;
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_locy_app_LlamaEngine_nativeVisionDescribe(
        JNIEnv *env, jclass,
        jstring jimage, jstring jquestion, jint max_tokens, jfloat temperature) {
    std::lock_guard<std::mutex> guard(g_vision_mutex);
    if (!g_mtmd || !g_vlm_model || !g_vlm_ctx) {
        return env->NewStringUTF("Vision model is not loaded.");
    }
    const char *image_path = env->GetStringUTFChars(jimage, nullptr);
    const char *question = env->GetStringUTFChars(jquestion, nullptr);
    auto cleanup = [&]() {
        if (image_path) env->ReleaseStringUTFChars(jimage, image_path);
        if (question) env->ReleaseStringUTFChars(jquestion, question);
    };
    if (!image_path || !question) {
        cleanup();
        return env->NewStringUTF("The image could not be read.");
    }

    const auto bitmap = mtmd_helper_bitmap_init_from_file(
            g_mtmd, image_path, false, mtmd_helper_init_opt_default());
    if (!bitmap.bitmap) {
        cleanup();
        return env->NewStringUTF("This image format is not supported.");
    }

    std::string instruction =
        "You are the eyes of another assistant. Describe this image precisely and objectively. "
        "Quote any visible text exactly, and report objects, people, colors, setting and their relationships. "
        "Do not answer any question, do not speculate, only describe what is visible.";
    if (question[0]) instruction += std::string("\nThe user asks: ") + question;

    std::string content = instruction + "\n" + std::string(mtmd_get_marker(g_mtmd));
    llama_chat_message chat[1] = {{"user", content.c_str()}};
    const char *tmpl = llama_model_chat_template(g_vlm_model, nullptr);
    std::string prompt;
    int32_t needed = tmpl ? llama_chat_apply_template(tmpl, chat, 1, true, nullptr, 0) : -1;
    if (needed > 0) {
        std::vector<char> buffer(static_cast<size_t>(needed) + 1, 0);
        llama_chat_apply_template(tmpl, chat, 1, true, buffer.data(), needed + 1);
        prompt = buffer.data();
    } else {
        prompt = content;
    }
    const llama_vocab *vocab = llama_model_get_vocab(g_vlm_model);
    if (llama_vocab_bos(vocab) >= 0) {
        const std::string bos = token_piece(vocab, llama_vocab_bos(vocab));
        if (!bos.empty() && prompt.compare(0, bos.size(), bos) != 0) prompt = bos + prompt;
    }

    mtmd_input_text text{ prompt.c_str(), prompt.size(), false, true };
    mtmd_input_chunks *chunks = mtmd_input_chunks_init();
    int32_t tokenized = mtmd_tokenize(g_mtmd, chunks, &text, &bitmap.bitmap, 1);
    if (tokenized != 0) {
        mtmd_input_chunks_free(chunks);
        mtmd_bitmap_free(bitmap.bitmap);
        cleanup();
        return env->NewStringUTF("The image could not be tokenized.");
    }

    llama_memory_clear(llama_get_memory(g_vlm_ctx), true);
    llama_pos n_past = 0;
    int32_t evaluated = mtmd_helper_eval_chunks(
            g_mtmd, g_vlm_ctx, chunks, 0, 0, llama_n_batch(g_vlm_ctx), true, &n_past);
    if (evaluated != 0) {
        mtmd_input_chunks_free(chunks);
        mtmd_bitmap_free(bitmap.bitmap);
        cleanup();
        return env->NewStringUTF("The image could not be processed.");
    }

    llama_sampler_chain_params sparams = llama_sampler_chain_default_params();
    sparams.no_perf = true;
    llama_sampler *sampler = llama_sampler_chain_init(sparams);
    llama_sampler_chain_add(sampler, llama_sampler_init_top_k(40));
    llama_sampler_chain_add(sampler, llama_sampler_init_top_p(0.9f, 1));
    llama_sampler_chain_add(sampler, llama_sampler_init_min_p(0.05f, 1));
    llama_sampler_chain_add(sampler, llama_sampler_init_temp(temperature > 0 ? temperature : 0.2f));
    llama_sampler_chain_add(sampler, llama_sampler_init_dist(1234u));

    const int32_t limit = max_tokens > 0 ? max_tokens : 256;
    std::string description;
    for (int32_t i = 0; i < limit; ++i) {
        llama_token token = llama_sampler_sample(sampler, g_vlm_ctx, -1);
        if (llama_vocab_is_eog(vocab, token) || token == llama_vocab_eos(vocab)) break;
        description += token_piece(vocab, token);
        llama_batch batch = llama_batch_get_one(&token, 1);
        if (llama_decode(g_vlm_ctx, batch) != 0) break;
    }

    llama_sampler_free(sampler);
    mtmd_input_chunks_free(chunks);
    mtmd_bitmap_free(bitmap.bitmap);
    cleanup();
    LOGI("description: %zu bytes", description.size());
    return env->NewStringUTF(description.c_str());
}

extern "C" JNIEXPORT void JNICALL
Java_com_locy_app_LlamaEngine_nativeUnloadVision(JNIEnv *, jclass) {
    std::lock_guard<std::mutex> guard(g_vision_mutex);
    if (g_mtmd) { mtmd_free(g_mtmd); g_mtmd = nullptr; }
    if (g_vlm_ctx) { llama_free(g_vlm_ctx); g_vlm_ctx = nullptr; }
    if (g_vlm_model) { llama_model_free(g_vlm_model); g_vlm_model = nullptr; }
}
