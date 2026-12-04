// documents テーブル1行に対応(ingest側で使う想定)
export interface DocumentRecord {
  id: string;
  fileName: string;
  sourceType: string;
  departmentVisibility: string[]; // 空配列=全社公開。MVPでは参照のみ、フィルタ未使用
  contentHash: string;
  createdAt: string;
}

// document_chunks テーブル1行に対応する「チャンク」の共通形(ingest側で使う想定)
export interface Chunk {
  documentId: string;
  chunkIndex: number;
  pageNumber: number | null;
  content: string;
}

// db/001_init.sql の match_document_chunks の戻り値列に1対1対応(列を増減しない)
export interface SearchResultItem {
  chunkId: string;
  documentId: string;
  fileName: string;
  pageNumber: number | null;
  content: string;
  similarity: number;
}
