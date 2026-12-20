import rawFriends from '../../../../data/friends.json?raw';

export interface FriendLink {
  name: string;
  url: string;
  avatar: string;
  description: string;
}

export function loadFriends(): FriendLink[] {
  const parsed = JSON.parse(rawFriends);
  if (!Array.isArray(parsed)) {
    throw new Error('data/friends.json must contain a JSON array');
  }
  return parsed.map((item, index) => {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.name !== 'string' ||
      typeof item.url !== 'string' ||
      typeof item.avatar !== 'string' ||
      typeof item.description !== 'string'
    ) {
      throw new Error(`Invalid friend entry at index ${index} in data/friends.json`);
    }
    return {
      name: item.name,
      url: item.url,
      avatar: item.avatar,
      description: item.description,
    };
  });
}
