// 連線設定。預設使用 PeerJS 提供的免費配對伺服器，不用自己架任何東西。
//
// 配對伺服器只負責讓兩個瀏覽器找到彼此，之後的遊戲資料由玩家之間直接傳送。
// 想改用自己的伺服器（https://github.com/peers/peerjs-server）時，填在 PEER_OPTIONS：
//   export const PEER_OPTIONS = { host: 'peer.example.com', port: 443, path: '/', secure: true };
export const PEER_OPTIONS = {};

// 房號前面加上的識別字。自己 fork 一份時可以改掉，就不會跟別人的房號撞在一起。
export const ROOM_PREFIX = 'zipai-tw-v1-';
