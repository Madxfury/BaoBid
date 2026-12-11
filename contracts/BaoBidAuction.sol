// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title BaoBid auction settlement on Sepolia
/// @notice Each BaoBid TAG (a Dabao chip with its own Ethereum key) signs
/// every bid it makes, for exactly the amount shown on its screen. When a
/// lot closes, the auctioneer posts the winning signed bid here; the
/// contract checks that the signature really comes from a registered TAG,
/// and then only that TAG's own wallet can pay, and only the exact amount.
/// The ETH goes straight on to the seller.
///
/// Bid signatures are EIP-712:
///   domain  {name "BaoBid", version "1", chainId, verifyingContract = this}
///   message Bid(uint256 lotId, uint256 amountWei)
contract BaoBidAuction {
    struct Lot {
        address winner;      // TAG wallet that must pay
        uint96  closedAt;
        uint256 amountWei;   // what the winner signed
        uint64  payBy;       // after this the operator may offer the lot to the runner-up
        bool    paid;
        uint8   offers;      // 1 = winner, 2 = runner-up
        string  title;
    }

    bytes32 public constant BID_TYPEHASH = keccak256("Bid(uint256 lotId,uint256 amountWei)");
    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    uint256 private constant HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    address public immutable operator;   // the auctioneer's laptop
    address payable public seller;       // receives every payment
    uint64  public payWindow = 120;      // seconds the winner has to pay

    mapping(address => uint8) public tagNumber;   // TAG wallet => 1, 2, ... (0 = not a TAG)
    mapping(uint256 => Lot) public lots;

    event TagRegistered(uint8 indexed tag, address indexed wallet);
    event SellerChanged(address indexed seller);
    event LotClosed(uint256 indexed lotId, uint8 indexed tag, address indexed winner, uint256 amountWei, string title);
    event LotOffered(uint256 indexed lotId, uint8 indexed tag, address indexed runnerUp, uint256 amountWei);
    event Paid(uint256 indexed lotId, uint8 indexed tag, address indexed winner, uint256 amountWei, address seller);

    error NotOperator();
    error BadSignature();
    error NotATag(address signer);
    error LotExists();
    error NoSuchLot();
    error AlreadyPaid();
    error NotWinner();
    error WrongAmount(uint256 expected, uint256 sent);
    error StillPayable(uint64 payBy);
    error AlreadyOffered();
    error SameBidder();
    error TransferFailed();

    modifier onlyOperator() {
        if (msg.sender != operator) revert NotOperator();
        _;
    }

    constructor(address payable seller_) {
        operator = msg.sender;
        seller = seller_ == address(0) ? payable(msg.sender) : seller_;
        emit SellerChanged(seller);
    }

    // ------------------------------------------------------------ setup

    function registerTag(uint8 tag, address wallet) external onlyOperator {
        require(tag != 0 && wallet != address(0), "bad tag");
        tagNumber[wallet] = tag;
        emit TagRegistered(tag, wallet);
    }

    function setSeller(address payable seller_) external onlyOperator {
        require(seller_ != address(0), "bad seller");
        seller = seller_;
        emit SellerChanged(seller_);
    }

    function setPayWindow(uint64 seconds_) external onlyOperator {
        require(seconds_ >= 30 && seconds_ <= 1 days, "bad window");
        payWindow = seconds_;
    }

    // ------------------------------------------------------------ bids

    function domainSeparator() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256("BaoBid"), keccak256("1"), block.chainid, address(this)));
    }

    function bidDigest(uint256 lotId, uint256 amountWei) public view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(),
                                          keccak256(abi.encode(BID_TYPEHASH, lotId, amountWei))));
    }

    /// The TAG wallet that signed this bid (the chip gives r || s; v is tried both ways off chain
    /// and passed as the 65th byte).
    function bidSigner(uint256 lotId, uint256 amountWei, bytes calldata sig) public view returns (address) {
        if (sig.length != 65) revert BadSignature();
        bytes32 r = bytes32(sig[0:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        if (v < 27) v += 27;
        if (uint256(s) > HALF_N || (v != 27 && v != 28)) revert BadSignature();
        address signer = ecrecover(bidDigest(lotId, amountWei), v, r, s);
        if (signer == address(0)) revert BadSignature();
        return signer;
    }

    // ------------------------------------------------------------ settlement

    /// The hammer: post the winning signed bid. Anyone could check the same thing off chain;
    /// only the operator records it, so a lot id cannot be taken by a stranger.
    function closeLot(uint256 lotId, uint256 amountWei, bytes calldata sig, string calldata title)
        external onlyOperator
    {
        if (lots[lotId].closedAt != 0) revert LotExists();
        address winner = bidSigner(lotId, amountWei, sig);
        uint8 tag = tagNumber[winner];
        if (tag == 0) revert NotATag(winner);
        lots[lotId] = Lot({
            winner: winner, closedAt: uint96(block.timestamp), amountWei: amountWei,
            payBy: uint64(block.timestamp) + payWindow, paid: false, offers: 1, title: title
        });
        emit LotClosed(lotId, tag, winner, amountWei, title);
    }

    /// Paid from the winning TAG's own wallet: the Dabao signs this transaction itself.
    function pay(uint256 lotId) external payable {
        Lot storage l = lots[lotId];
        if (l.closedAt == 0) revert NoSuchLot();
        if (l.paid) revert AlreadyPaid();
        if (msg.sender != l.winner) revert NotWinner();
        if (msg.value != l.amountWei) revert WrongAmount(l.amountWei, msg.value);
        l.paid = true;
        address payable to = seller;
        (bool ok, ) = to.call{value: msg.value}("");
        if (!ok) revert TransferFailed();
        emit Paid(lotId, tagNumber[msg.sender], msg.sender, msg.value, to);
    }

    /// The winner did not pay in time: offer the lot to the runner-up at their own
    /// highest signed bid. Only once per lot.
    function offerToRunnerUp(uint256 lotId, uint256 amountWei, bytes calldata sig) external onlyOperator {
        Lot storage l = lots[lotId];
        if (l.closedAt == 0) revert NoSuchLot();
        if (l.paid) revert AlreadyPaid();
        if (block.timestamp <= l.payBy) revert StillPayable(l.payBy);
        if (l.offers != 1) revert AlreadyOffered();
        address runnerUp = bidSigner(lotId, amountWei, sig);
        uint8 tag = tagNumber[runnerUp];
        if (tag == 0) revert NotATag(runnerUp);
        if (runnerUp == l.winner) revert SameBidder();
        l.winner = runnerUp;
        l.amountWei = amountWei;
        l.payBy = uint64(block.timestamp) + payWindow;
        l.offers = 2;
        emit LotOffered(lotId, tag, runnerUp, amountWei);
    }
}
