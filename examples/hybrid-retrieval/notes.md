# Notes

## Problem
- QA systems for low-resource languages need a retriever, but dense retrievers are trained mostly on English and transfer poorly (@karpukhin2020dpr, @thakur2021beir).
- BM25 is a strong baseline when there is little training data (@robertson2009bm25, @thakur2021beir).
- Gap: few studies check whether simple hybrid retrieval closes the gap for low-resource languages without in-language training data.

## What we did
- 3 languages: Swahili, Bengali, Yoruba. 1,200 test questions per language, 3,600 in total.
- Compared BM25, a multilingual dense retriever (mDPR), a hybrid that fuses both rankings with reciprocal rank fusion (@cormack2009rrf), and the hybrid plus a cross-encoder reranker on the top 100.
- The reranker was fine-tuned on English data only. No in-language training data was used anywhere.
- Metrics: Recall@20 and nDCG@10. Latency per query measured on a single GPU.
- Ablation: removed the reranker, BM25, or the dense retriever one at a time.

## What we found
- Hybrid + reranker is best on both metrics; plain hybrid already beats both single retrievers.
- Dense alone is worse than BM25 on these languages.
- Gains hold in all three languages.
- Removing BM25 hurts more than removing the dense retriever.
- The reranker adds most of the latency.

## What we think it means
- Lexical matching carries most of the signal when the dense model has not seen the language; the dense model adds complementary matches.
- An English-only reranker still helps, so cross-lingual transfer works better at the reranking stage than at the retrieval stage. This is our interpretation; we did not test it directly.

## Limitations
- Only three languages, all with Latin or Bengali script.
- Test questions were translated from English, which may favour lexical overlap.
- The reranker is slow; late-interaction models (@khattab2020colbert) might be a faster option, not tested here.

## Contributions
- A controlled comparison of lexical, dense, and hybrid retrieval in three low-resource languages.
- Evidence that BM25 + dense fusion with an English-only reranker works without in-language training data.
- An ablation showing which component matters most.
